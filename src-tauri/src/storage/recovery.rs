use super::{disk, Draft, Entry, Result, Storage, Value, MAX_DOCUMENT, MIB};
use std::{
    fs,
    path::{Path, PathBuf},
};

const SETTINGS: &str = "settings.json";
const ACCESS: &str = "__qiyeAccess";
// JSON escaping can consume 6 bytes for one control byte.
const DRAFT_LIMIT: usize = 6 * MAX_DOCUMENT + MIB;

fn draft_file(id: &str) -> Result<String> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    {
        return Err("草稿标识无效".into());
    }
    Ok(format!("draft-{id}.json"))
}

fn sidecar(name: &str) -> Option<(&str, bool)> {
    let (id, suffix) = name.strip_prefix(".draft-")?.split_once(".json.qiye-")?;
    draft_file(id).ok()?;
    let (stamp, kind) = suffix.split_once('.')?;
    disk::generated_time(stamp)?;
    match kind {
        "tmp" => Some((id, false)),
        "bak" => Some((id, true)),
        _ => None,
    }
}

fn decode_record(path: &Path, id: &str) -> Result<Draft> {
    let bytes = disk::read_record(path, DRAFT_LIMIT)?;
    let draft: Draft = serde_json::from_slice(&bytes)
        .map_err(|_| format!("无法解析草稿文件，已保留原件 {}", path.display()))?;
    if draft.id != id || draft.text.len() > MAX_DOCUMENT {
        return Err(format!("草稿内容异常，已保留原件 {}", path.display()));
    }
    Ok(draft)
}

// A process can stop after sync_all but before replacement, or during the
// Windows backup/replace sequence. Only a complete record with a matching
// filename and internal ID can be promoted. Never overwrite a valid primary.
fn recover_sidecars(dir: &Path) -> Result<()> {
    let mut candidates = vec![];
    for file in fs::read_dir(dir).map_err(disk::error)?.flatten() {
        let path = file.path();
        if disk::name(&path).ok().and_then(sidecar).is_some() {
            candidates.push(path);
        }
    }
    // Newer staging files sort before older files or same-generation backups.
    candidates.sort_unstable_by(|a, b| b.cmp(a));
    for path in candidates {
        let name = disk::name(&path)?;
        let Some((id, backup)) = sidecar(name) else {
            continue;
        };
        let Ok(mut record) = decode_record(&path, id) else {
            // Leave damaged or incomplete files in place for manual recovery.
            continue;
        };
        let target = dir.join(draft_file(id)?);
        if !target.try_exists().unwrap_or(true) {
            let _ = disk::move_new(&path, &target);
            continue;
        }
        if let Ok(primary) = decode_record(&target, id) {
            if backup
                || (primary.path == record.path
                    && primary.text == record.text
                    && primary.bom == record.bom
                    && primary.eol == record.eol)
            {
                let _ = disk::remove(&path);
                continue;
            }
        }
        // Divergent or corrupt primary: keep both. A deterministic new ID
        // prevents repeated interruptions from creating an unbounded number
        // of copies on every launch.
        record.id = format!("recovered-{}", &disk::hash(name.as_bytes())[..24]);
        let copy = dir.join(draft_file(&record.id)?);
        if !copy.try_exists().unwrap_or(true)
            && disk::write_json(&copy, &record, DRAFT_LIMIT).is_ok()
        {
            let _ = disk::remove(&path);
        }
    }
    Ok(())
}

impl Storage {
    fn draft_io(&self) -> Result<std::sync::MutexGuard<'_, ()>> {
        self.0
            .draft_io
            .lock()
            .map_err(|_| "草稿存储异常，请重新启动栖页".into())
    }

    fn settings_record(&self) -> Result<Value> {
        let path = self.0.data.join(SETTINGS);
        if !path.try_exists().map_err(disk::error)? {
            return Ok(serde_json::json!({}));
        }
        let bytes = disk::read_record(&path, MIB)?;
        // An interrupted update from an older app should not block startup.
        Ok(serde_json::from_slice::<Value>(&bytes)
            .ok()
            .filter(|value| value.is_object())
            .unwrap_or_else(|| serde_json::json!({})))
    }

    pub(super) fn session_entries(&self) -> Vec<Entry> {
        self.settings_record()
            .ok()
            .and_then(|mut record| serde_json::from_value(record[ACCESS].take()).ok())
            .unwrap_or_default()
    }

    pub(super) fn settings(&self) -> Result<Value> {
        let mut record = self.settings_record()?;
        if let Some(map) = record.as_object_mut() {
            map.remove(ACCESS);
        }
        Ok(record)
    }

    pub(super) fn save_settings(&self, value: &Value) -> Result<()> {
        if !value.is_object() {
            return Err("设置必须为 JSON 对象".into());
        }
        let mut record = value.clone();
        record[ACCESS] =
            serde_json::to_value(self.session_grants(value)?).map_err(|e| e.to_string())?;
        let bytes = serde_json::to_vec(&record).map_err(|e| e.to_string())?;
        if bytes.len() > MIB {
            return Err("设置内容超过 1 MiB 上限".into());
        }
        let _guard = self
            .0
            .settings_io
            .lock()
            .map_err(|_| "设置存储异常，请重新启动栖页")?;
        disk::write(&self.0.data.join(SETTINGS), &bytes)
    }

    fn drafts_dir(&self) -> Result<PathBuf> {
        disk::directory(&self.0.data, "drafts")
    }

    fn draft_keys(&self, dir: &Path) -> Result<Vec<String>> {
        recover_sidecars(dir)?;
        let mut drafts = vec![];
        for item in fs::read_dir(dir).map_err(disk::error)?.flatten() {
            let path = item.path();
            let Ok(name) = disk::name(&path) else {
                continue;
            };
            let Some(id) = name
                .strip_prefix("draft-")
                .and_then(|s| s.strip_suffix(".json"))
            else {
                continue;
            };
            if draft_file(id).is_err() {
                continue;
            }
            let Ok(meta) = item.metadata() else { continue };
            if !meta.is_file() || meta.is_symlink() {
                continue;
            }
            drafts.push((meta.modified().ok(), id.to_owned()));
        }
        drafts.sort_unstable_by(|a, b| b.cmp(a));
        Ok(drafts.into_iter().map(|(_, id)| id).collect())
    }

    fn read_record(&self, dir: &Path, id: &str) -> Result<Draft> {
        let path = dir.join(draft_file(id)?);
        let mut draft = decode_record(&path, id)?;
        if let Some(origin) = &draft.path {
            if self.grant_draft(Path::new(origin)).is_err() {
                // Even a malformed origin must not lose the text.
                draft.path = None;
                draft.version = None;
            }
        }
        Ok(draft)
    }

    pub(super) fn draft_ids(&self) -> Result<Vec<String>> {
        let _guard = self.draft_io()?;
        self.draft_keys(&self.drafts_dir()?)
    }

    pub(super) fn draft(&self, id: &str) -> Result<Draft> {
        let _guard = self.draft_io()?;
        self.read_record(&self.drafts_dir()?, id)
    }

    pub(super) fn drafts(&self) -> Result<Vec<Draft>> {
        let _guard = self.draft_io()?;
        let dir = self.drafts_dir()?;
        // Backward-compatible bulk API. A corrupt record never hides the rest.
        let mut drafts: Vec<_> = self
            .draft_keys(&dir)?
            .into_iter()
            .filter_map(|id| self.read_record(&dir, &id).ok())
            .collect();
        drafts.sort_by_key(|draft| std::cmp::Reverse(draft.modified));
        Ok(drafts)
    }

    pub(super) fn save_draft(&self, draft: Draft) -> Result<()> {
        let name = draft_file(&draft.id)?;
        if draft.text.len() > MAX_DOCUMENT {
            return Err("草稿超过 32 MiB 上限".into());
        }
        if let Some(origin) = &draft.path {
            // Preserve a draft even if the original volume disappeared.
            // This only checks the grant; it never touches the original path.
            self.check_grant(Path::new(origin), false)?;
        }
        let _guard = self.draft_io()?;
        disk::write_json(&self.drafts_dir()?.join(name), &draft, DRAFT_LIMIT)
    }

    pub(super) fn remove_draft(&self, id: &str) -> Result<()> {
        let _guard = self.draft_io()?;
        let file = draft_file(id)?;
        let dir = self.drafts_dir()?;
        // Explicitly discarded drafts must not reappear after a failed
        // backup cleanup. Only touch generated names for this exact ID.
        for entry in fs::read_dir(&dir).map_err(disk::error)?.flatten() {
            let path = entry.path();
            if matches!(disk::name(&path).ok().and_then(sidecar), Some((other, _)) if id == other)
                && entry.file_type().is_ok_and(|kind| kind.is_file())
                && decode_record(&path, id).is_ok()
            {
                disk::remove(&path)?;
            }
        }
        disk::remove(&dir.join(file))
    }
}
