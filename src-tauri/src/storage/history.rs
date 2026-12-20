//! Immutable snapshots of the previous on-disk bytes, keyed by the canonical
//! document path. Neither a document name nor a renderer-supplied ID is ever
//! interpolated directly into an arbitrary filesystem path.

use super::{disk, documents, Result, Snapshot, Storage, MAX_DOCUMENT, MIB};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

const PER_DOCUMENT: usize = 40;
const TOTAL_SIZE: u64 = (128 * MIB) as u64;
const TOTAL_COUNT: usize = 2_048;

#[derive(Default)]
pub(super) struct WriteState {
    // A lower bound. Per-document pruning may free additional space. Rescan
    // only on first save and when the cached headroom has been consumed.
    remaining: Option<Capacity>,
    // Durable backups reserved for commits whose outcome is not yet known.
    // Invisible to the normal timeline and never eligible for pruning.
    pending: HashSet<PathBuf>,
}

pub(super) struct Pending {
    file: PathBuf,
    size: u64,
}

impl WriteState {
    fn committed(&self, mut files: Vec<Version>) -> Vec<Version> {
        if !self.pending.is_empty() {
            files.retain(|v| !self.pending.contains(&v.path));
        }
        files
    }
}

struct Capacity {
    count: usize,
    bytes: u64,
}

impl Capacity {
    fn after(self, size: u64) -> Option<Self> {
        Some(Self {
            count: self.count.checked_sub(1)?,
            bytes: self.bytes.checked_sub(size)?,
        })
    }
}

struct Version {
    path: PathBuf,
    info: Snapshot,
}

fn snapshot_id(name: &str) -> Option<(&str, u64)> {
    let id = name.strip_suffix(".snapshot")?;
    Some((id, disk::generated_time(id)?))
}

fn versions(folder: &Path) -> Result<Vec<Version>> {
    let mut files = vec![];
    for item in fs::read_dir(folder).map_err(disk::error)?.flatten() {
        let path = item.path();
        let Ok(name) = disk::name(&path) else {
            continue;
        };
        let Some((id, modified)) = snapshot_id(name) else {
            continue;
        };
        let Ok(meta) = item.metadata() else { continue };
        if meta.is_file() {
            let info = Snapshot {
                id: id.to_owned(),
                modified,
                size: meta.len(),
            };
            files.push(Version { info, path });
        }
    }
    files.sort_unstable_by(|a, b| b.info.id.cmp(&a.info.id));
    Ok(files)
}

fn all_versions(root: &Path) -> Result<Vec<Version>> {
    let mut files = vec![];
    for item in fs::read_dir(root).map_err(disk::error)?.flatten() {
        let path = item.path();
        let Ok(name) = disk::name(&path) else {
            continue;
        };
        if name.len() != 64 || !name.bytes().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        if item.file_type().is_ok_and(|kind| kind.is_dir()) && disk::canonical(&path)? == path {
            files.extend(versions(&path)?);
        }
    }
    files.sort_unstable_by(|a, b| b.info.id.cmp(&a.info.id));
    Ok(files)
}

fn prune(entries: Vec<Version>, max_count: usize, max_size: u64) -> Result<Capacity> {
    let mut capacity = Capacity {
        count: max_count,
        bytes: max_size,
    };
    let mut full = false;
    for entry in entries {
        if !full && capacity.count > 0 && capacity.bytes >= entry.info.size {
            capacity.count -= 1;
            capacity.bytes -= entry.info.size;
        } else {
            full = true;
            disk::remove(&entry.path)?;
            if let Some(folder) = entry.path.parent() {
                // Only an empty hash directory can be removed. Foreign files,
                // abandoned backups and unrelated directories stay untouched.
                let _ = fs::remove_dir(folder);
            }
        }
    }
    Ok(capacity)
}

impl Storage {
    fn history_root(&self) -> Result<PathBuf> {
        disk::directory(&self.0.data, "history")
    }

    fn history_dir(&self, path: &Path) -> Result<PathBuf> {
        let key = disk::hash(disk::str_path(path)?.as_bytes());
        disk::directory(&self.history_root()?, &key)
    }

    // Reserve a fully durable copy BEFORE replacement, but don't evict older
    // versions for a save that may fail (e.g. a sharing violation). If the
    // process dies, this complete copy becomes visible on the next launch.
    pub(super) fn begin_snapshot(&self, path: &Path, previous: &[u8]) -> Result<Pending> {
        let mut state = self.writes()?;
        let dir = self.history_dir(path)?;
        let file = dir.join(format!("{}.snapshot", disk::unique()));
        disk::replace(&file, previous, false, || Ok(()))
            .map_err(|e| format!("未能备份原文，请另存为新文档。{e}"))?;
        state.pending.insert(file.clone());
        Ok(Pending {
            file,
            size: previous.len() as u64,
        })
    }

    pub(super) fn finish_snapshot(&self, pending: Pending, committed: bool) -> Result<()> {
        let mut state = self.writes()?;
        state.pending.remove(&pending.file);
        if !committed {
            return disk::remove(&pending.file);
        }
        let remaining = state.remaining.take().and_then(|c| c.after(pending.size));
        let dir = disk::parent(&pending.file)?;
        prune(state.committed(versions(dir)?), PER_DOCUMENT, TOTAL_SIZE)?;
        state.remaining = Some(if let Some(left) = remaining {
            left
        } else {
            prune(
                state.committed(all_versions(&self.history_root()?)?),
                TOTAL_COUNT,
                TOTAL_SIZE,
            )?
        });
        Ok(())
    }

    pub(super) fn history(&self, path: &Path) -> Result<Vec<Snapshot>> {
        // This lookup touches only local history. Do not stat the document:
        // the original volume may have been unplugged or the folder deleted.
        self.check_grant(path, false)?;
        let state = self.writes()?;
        let dir = self.history_dir(path)?;
        Ok(state
            .committed(versions(&dir)?)
            .into_iter()
            .map(|entry| entry.info)
            .collect())
    }

    pub(super) fn read_history(&self, path: &Path, id: &str) -> Result<String> {
        self.check_grant(path, false)?;
        let state = self.writes()?;
        let file = state
            .committed(versions(&self.history_dir(path)?)?)
            .into_iter()
            .find(|entry| entry.info.id == id)
            .ok_or_else(|| "找不到这个历史版本".to_string())?
            .path;
        documents::plain(disk::read(&file, MAX_DOCUMENT)?)
    }

    pub(super) fn clear_history(&self, path: Option<&Path>) -> Result<()> {
        let state = self.writes()?;
        let files = if let Some(path) = path {
            self.check_grant(path, false)?;
            versions(&self.history_dir(path)?)?
        } else {
            all_versions(&self.history_root()?)?
        };
        prune(state.committed(files), 0, 0).map(|_| ())
    }

    pub(super) fn move_history(&self, old: &Path, new: &Path) -> Result<()> {
        let _state = self.writes()?;
        let old_dir = self.history_dir(old)?;
        let new_dir = self.history_dir(new)?;
        for entry in versions(&old_dir)? {
            let to = new_dir.join(disk::name(&entry.path)?);
            disk::move_new(&entry.path, &to).map_err(disk::error)?;
        }
        let _ = fs::remove_dir(&old_dir);
        prune(versions(&new_dir)?, PER_DOCUMENT, TOTAL_SIZE).map(|_| ())
    }
}

#[cfg(test)]
#[test]
fn size_budget_keeps_newest_snapshots_without_removing_other_files() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    for _ in 0..4 {
        let path = dir.join(format!("{}.snapshot", disk::unique()));
        fs::write(path, b"12345").unwrap();
    }
    fs::write(dir.join("notes.txt"), b"unrelated").unwrap();
    let old = versions(dir).unwrap();
    let newest = old[0].info.id.clone();
    let capacity = prune(old, 20, 11).unwrap();
    let retained = versions(dir).unwrap();
    assert_eq!(retained.len(), 2);
    assert_eq!(retained[0].info.id, newest);
    assert_eq!(capacity.bytes, 1);
    assert_eq!(capacity.count, 18);
    assert!(capacity.after(2).is_none());
    assert!(dir.join("notes.txt").is_file());
}
