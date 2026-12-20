use super::{disk, Entry, Result, Storage, Value, DENIED, MIB};
use std::{
    collections::HashSet,
    fs,
    path::{Component, Path, PathBuf},
    sync::MutexGuard,
};

const RECENT_LIMIT: usize = 24;
const SESSION_LIMIT: usize = 80;
const RECENT_FILE: &str = "recent.json";

#[derive(Default)]
pub(super) struct Grants {
    files: HashSet<PathBuf>,
    roots: HashSet<PathBuf>,
    recent: Vec<Entry>,
}

impl Grants {
    fn allow(&mut self, path: PathBuf, is_dir: bool) {
        if is_dir {
            self.roots.insert(path);
        } else {
            self.files.insert(path);
        }
    }

    fn contains(&self, path: &Path, dir: bool) -> bool {
        (!dir && self.files.contains(path)) || self.roots.iter().any(|root| path.starts_with(root))
    }
}

impl Entry {
    fn new(path: &Path, is_dir: bool) -> Result<Self> {
        let full = disk::str_path(path)?;
        Ok(Self {
            path: full.to_owned(),
            name: disk::name(path).unwrap_or(full).to_owned(),
            is_dir,
        })
    }
}

pub(super) fn markdown(path: &Path) -> bool {
    path.extension().and_then(|s| s.to_str()).is_some_and(|s| {
        matches!(
            s.to_ascii_lowercase().as_str(),
            "md" | "markdown" | "mdown" | "mkd" | "mkdn" | "mdx" | "txt"
        )
    })
}

pub(super) fn visible(name: &str, meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x6 != 0 {
            return false;
        }
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::macos::fs::MetadataExt;
        if meta.st_flags() & libc::UF_HIDDEN != 0 {
            return false;
        }
    }
    !name.starts_with('.')
        && !name.eq_ignore_ascii_case("node_modules")
        && valid_name(name)
        && !meta.is_symlink()
}

// In particular, never accept Windows alternate data streams, device names,
// drive-relative filenames or names that alias after Win32 normalization.
#[cfg(windows)]
pub(super) fn valid_name(name: &str) -> bool {
    if name.is_empty()
        || name.ends_with(['.', ' '])
        || name.encode_utf16().count() > 255
        || name
            .chars()
            .any(|c| c.is_control() || r#"\/:*?"<>|"#.contains(c))
    {
        return false;
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    if matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) {
        return false;
    }
    !matches!(
        stem.strip_prefix("COM")
            .or_else(|| stem.strip_prefix("LPT")),
        Some("0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³")
    )
}

#[cfg(not(windows))]
pub(super) fn valid_name(name: &str) -> bool {
    // Colons, question marks and DOS device names are ordinary Unix names.
    // The UI treats a backslash as a separator even on Unix.
    !matches!(name, "" | "." | "..")
        && !name
            .chars()
            .any(|c| c.is_control() || matches!(c, '/' | '\\'))
}

pub(super) fn validate(path: &Path, dir: bool) -> Result<()> {
    if !path.is_absolute()
        || !path.components().all(|part| match part {
            Component::Normal(n) => n.to_str().is_some_and(valid_name),
            Component::RootDir => true,
            #[cfg(windows)]
            Component::Prefix(p) => matches!(
                p.kind(),
                std::path::Prefix::Disk(_) | std::path::Prefix::UNC(..)
            ),
            _ => false,
        })
    {
        return Err("路径或文件名无效".into());
    }
    if !dir && !markdown(path) {
        return Err("请选择 Markdown 或 TXT 文档".into());
    }
    Ok(())
}

fn resolve(path: &Path) -> Result<PathBuf> {
    match fs::symlink_metadata(path) {
        Ok(_) => disk::canonical(path),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let parent = disk::canonical(disk::parent(path)?)?;
            if !parent.is_dir() {
                return Err("找不到上级文件夹".into());
            }
            Ok(parent.join(disk::name(path)?))
        }
        Err(e) => Err(disk::error(e)),
    }
}

#[cfg(windows)]
fn native_name(path: &Path) -> Result<()> {
    use std::path::Prefix;
    // Reject Win32 devices and named pipes before any metadata call. A
    // native picker may nevertheless return a normal, extended disk path.
    if !path.components().all(|part| match part {
        Component::Prefix(p) => matches!(
            p.kind(),
            Prefix::Disk(_) | Prefix::UNC(..) | Prefix::VerbatimDisk(_) | Prefix::VerbatimUNC(..)
        ),
        Component::Normal(value) => value.to_str().is_some_and(valid_name),
        _ => true,
    }) {
        return Err("路径不能包含设备名、非法字符或过长的文件名".into());
    }
    Ok(())
}

fn same_spelling(real: &Path, requested: &Path) -> bool {
    #[cfg(windows)]
    {
        // Relative links often use a different case. A second strict grant
        // check on the resolved path still protects case-sensitive folders.
        real == requested || real.as_os_str().eq_ignore_ascii_case(requested.as_os_str())
    }
    #[cfg(not(windows))]
    {
        real == requested
    }
}

impl Storage {
    fn grants(&self) -> Result<MutexGuard<'_, Grants>> {
        self.0
            .grants
            .lock()
            .map_err(|_| "文件权限服务不可用，请重新启动栖页".into())
    }

    pub(super) fn restore_grants(&self) -> Result<()> {
        // Do not stat every recently used path on startup: it can involve
        // unplugged media, OneDrive downloads or disconnected network drives.
        for entry in self.session_entries() {
            let path = Path::new(&entry.path);
            if validate(path, entry.is_dir).is_ok() {
                self.grants()?.allow(path.to_owned(), entry.is_dir);
            }
        }
        let path = self.0.data.join(RECENT_FILE);
        let Ok(bytes) = disk::read_record(&path, MIB) else {
            return Ok(());
        };
        let Ok(entries) = serde_json::from_slice::<Vec<Entry>>(&bytes) else {
            return Ok(());
        };
        let mut grants = self.grants()?;
        for entry in entries.into_iter().take(RECENT_LIMIT) {
            let path = Path::new(&entry.path);
            if validate(path, entry.is_dir).is_ok() {
                grants.allow(path.to_owned(), entry.is_dir);
                grants.recent.push(entry);
            }
        }
        Ok(())
    }

    // Active tabs/folder can outlive the MRU limit or a manual MRU clear.
    // Settings from JS may *request* persistence, never establish access.
    pub(super) fn session_grants(&self, settings: &Value) -> Result<Vec<Entry>> {
        let grants = self.grants()?;
        let mut entries = vec![];
        let mut keep = |text: &str, dir: bool| {
            let path = Path::new(text);
            if validate(path, dir).is_ok() && grants.contains(path, dir) {
                if let Ok(entry) = Entry::new(path, dir) {
                    entries.push(entry);
                }
            }
        };
        if let Some(root) = settings["root"].as_str() {
            keep(root, true);
        }
        if let Some(paths) = settings["opened"].as_array() {
            for path in paths
                .iter()
                .rev()
                .take(SESSION_LIMIT)
                .filter_map(Value::as_str)
            {
                keep(path, false);
            }
        }
        Ok(entries)
    }

    /// Native UI boundary. The canonical string returned here is the one
    /// passed to the renderer and used for all subsequent commands.
    pub fn grant(&self, path: impl AsRef<Path>) -> Result<String> {
        #[cfg(windows)]
        native_name(path.as_ref())?;
        let path = resolve(path.as_ref())?;
        let dir = path.is_dir();
        validate(&path, dir)?;
        if !dir && path.try_exists().map_err(disk::error)? && !path.is_file() {
            return Err("只能打开普通文稿文件".into());
        }
        self.grants()?.allow(path.clone(), dir);
        if dir {
            self.remember(&path, true, None);
        }
        Ok(disk::str_path(&path)?.to_owned())
    }

    // Unlike a native path deliberately chosen by the user, the initial
    // examples directory can be opened automatically at application startup.
    pub(crate) fn grant_examples(&self, path: &Path) -> Result<String> {
        let name = disk::name(path)?;
        if !matches!(name, "栖页手记" | "Folby Notebook" | "Folby ノート") {
            return Err(DENIED.into());
        }
        let expected = self.0.data.join(name);
        let meta = fs::symlink_metadata(path).map_err(disk::error)?;
        if !meta.is_dir() || meta.is_symlink() {
            return Err(DENIED.into());
        }
        let actual = disk::canonical(path)?;
        if actual != expected || !actual.is_dir() {
            return Err(DENIED.into());
        }
        self.grants()?.allow(actual.clone(), true);
        self.remember(&actual, true, None);
        Ok(disk::str_path(&actual)?.to_owned())
    }

    pub(super) fn grant_draft(&self, path: &Path) -> Result<()> {
        validate(path, false)?;
        self.grants()?.allow(path.to_owned(), false);
        Ok(())
    }

    /// Verify the lexical scope *before* touching a potentially remote path.
    /// Then recheck the physical path so a replaced junction, symlink, or a
    /// symlinked parent of a new file cannot escape the grant.
    pub(super) fn check_grant(&self, path: &Path, dir: bool) -> Result<()> {
        validate(path, dir)?;
        if !self.grants()?.contains(path, dir) {
            return Err(DENIED.into());
        }
        Ok(())
    }

    pub(super) fn granted_folder(&self, path: &Path) -> Result<PathBuf> {
        validate(path, true)?;
        self.grants()?
            .roots
            .iter()
            .filter(|root| path.starts_with(root))
            .max_by_key(|root| root.components().count())
            .cloned()
            .ok_or_else(|| DENIED.into())
    }

    pub(super) fn resolve_authorized(&self, path: &Path, dir: bool) -> Result<PathBuf> {
        self.check_grant(path, dir)?;
        let real = resolve(path)?;
        if !same_spelling(&real, path) || (dir && !real.is_dir()) || (!dir && real.is_dir()) {
            return Err(DENIED.into());
        }
        if real != path {
            self.check_grant(&real, dir)?;
        }
        Ok(real)
    }

    /// Native picker defaults or Explorer navigation. Never launches a file.
    pub fn authorized(&self, path: &Path) -> Result<PathBuf> {
        if let Ok(doc) = self.document(path) {
            if doc.is_file() {
                return Ok(doc);
            }
        }
        self.resolve_authorized(path, true)
    }

    pub(super) fn document(&self, path: &Path) -> Result<PathBuf> {
        self.resolve_authorized(path, false)
    }

    pub(super) fn image_root(&self, doc: &Path) -> Result<PathBuf> {
        let parent = disk::parent(doc)?;
        Ok(self
            .grants()?
            .roots
            .iter()
            .filter(|root| parent.starts_with(root))
            .min_by_key(|root| root.components().count())
            .cloned()
            .unwrap_or_else(|| parent.to_owned()))
    }

    pub(super) fn recent(&self) -> Result<Vec<Entry>> {
        Ok(self.grants()?.recent.clone())
    }

    pub(super) fn clear_recent(&self) -> Result<()> {
        let _io = self.0.recent_io.lock().map_err(|_| "最近记录存储异常")?;
        disk::remove(&self.0.data.join(RECENT_FILE))?;
        self.grants()?.recent.clear();
        // Current open tabs and folders stay accessible until exit.
        Ok(())
    }

    pub(super) fn remember(&self, path: &Path, dir: bool, renamed_from: Option<&Path>) {
        // A successful document commit must not turn into a false save error
        // just because the MRU metadata could not be written.
        let Ok(entry) = Entry::new(path, dir) else {
            return;
        };
        let Ok(_io) = self.0.recent_io.lock() else {
            return;
        };
        let Ok(mut grants) = self.grants() else {
            return;
        };
        if let Some(old) = renamed_from {
            grants.files.remove(old);
            grants.files.insert(path.to_owned());
            grants.recent.retain(|row| Path::new(&row.path) != old);
        } else if grants.recent.first() == Some(&entry) {
            return;
        }
        grants.recent.retain(|row| Path::new(&row.path) != path);
        grants.recent.insert(0, entry);
        grants.recent.truncate(RECENT_LIMIT);
        let recent = grants.recent.clone();
        drop(grants);
        if let Ok(bytes) = serde_json::to_vec(&recent) {
            let _ = disk::write(&self.0.data.join(RECENT_FILE), &bytes);
        }
    }

    pub(super) fn folder(&self, path: &Path) -> Result<Vec<Entry>> {
        let folder = self.resolve_authorized(path, true)?;
        let mut entries = vec![];
        for item in fs::read_dir(folder).map_err(disk::error)?.flatten() {
            let path = item.path();
            let (Ok(kind), Ok(name)) = (item.file_type(), disk::name(&path)) else {
                continue;
            };
            // On Unix the directory entry already supplies the file type in
            // common filesystems. Avoid stat'ing every unrelated asset.
            if !(kind.is_dir() || kind.is_file() && markdown(&path)) {
                continue;
            }
            if let Ok(meta) = item.metadata() {
                if !visible(name, &meta) {
                    continue;
                }
                entries.push(Entry::new(&path, meta.is_dir())?);
            }
        }
        entries.sort_by_cached_key(|e| (!e.is_dir, e.name.to_lowercase()));
        Ok(entries)
    }

    pub(super) fn rename(&self, path: &Path, name: &str) -> Result<String> {
        if !valid_name(name) || !markdown(Path::new(name)) {
            return Err("请使用有效的文件名，并保留 Markdown 或 TXT 扩展名".into());
        }
        self.check_grant(path, false)?;
        self.coordinate(&[path, &path.with_file_name(name)], || {
            let path = self.document(path)?;
            if !path.is_file() {
                return Err("要重命名的文档不存在".into());
            }
            let new = path.with_file_name(name);
            if new != path {
                disk::move_new(&path, &new).map_err(disk::error)?;
                self.remember(&new, false, Some(&path));
                let _ = self.move_history(&path, &new);
            }
            Ok(disk::str_path(&new)?.to_owned())
        })
    }
}
