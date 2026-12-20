//! Native, local-only file service. A path supplied by the webview is never
//! itself a grant. Only the native picker, shell arguments and drops may call
//! `grant`. Restoring a recent entry never expands a file grant into a folder.

mod access;
mod disk;
mod documents;
mod history;
mod images;
mod local;
#[cfg(test)]
mod perf;
mod recovery;
mod search;
mod sizes;
#[cfg(test)]
mod tests;
pub(crate) mod transport;

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{atomic::AtomicU64, Arc, Mutex, MutexGuard, Weak},
};

pub(crate) use disk::write_export;
pub(crate) use images::{decode_image, raster, raster_frame, ImageSource, IMAGES, MAX_IMAGE};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

type Result<T> = std::result::Result<T, String>;
const MIB: usize = 1024 * 1024;
const MAX_DOCUMENT: usize = 32 * MIB;
const CONFLICT: &str = "CONFLICT";
const DENIED: &str = "无权访问此路径，请通过打开对话框重新选择";

#[derive(Clone)]
pub struct Storage(Arc<Inner>);

struct Inner {
    data: PathBuf,
    grants: Mutex<access::Grants>,
    search_generation: AtomicU64,
    verified: Mutex<documents::VerifiedFiles>,
    // A blocked removable or network volume must not delay another tab's
    // local recovery write, or prevent saving preferences.
    // A valid sidecar may be readable but temporarily impossible to move.
    // Keep its path, not its contents, until the next recovery scan.
    draft_io: Mutex<recovery::RecoverySources>,
    settings_io: Mutex<()>,
    recent_io: Mutex<()>,
    paths: Mutex<HashMap<PathBuf, Weak<Mutex<()>>>>,
    // This lock covers local history only. Never hold it across a write to
    // a user document, which could be on an unresponsive external volume.
    writes: Mutex<history::WriteState>,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    path: String,
    name: String,
    is_dir: bool,
}

#[derive(Serialize, Debug)]
pub struct Document {
    path: String,
    text: String,
    version: String,
    bom: bool,
    eol: Eol,
    modified: u64,
}

#[derive(Serialize, Debug)]
pub struct Saved {
    path: String,
    version: String,
    modified: u64,
}

#[derive(Serialize, Deserialize, Clone, Copy, Default, Debug, PartialEq)]
#[serde(rename_all = "UPPERCASE")]
pub enum Eol {
    #[default]
    Lf,
    Crlf,
    Cr,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct Draft {
    id: String,
    path: Option<String>,
    text: String,
    version: Option<String>,
    modified: u64,
    #[serde(default)]
    bom: Option<bool>,
    #[serde(default)]
    eol: Option<Eol>,
}

#[derive(Serialize, Debug)]
pub struct Snapshot {
    id: String,
    modified: u64,
    size: u64,
}

impl Storage {
    pub fn new(app_data_dir: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&app_data_dir).map_err(disk::error)?;
        let data = disk::canonical(&app_data_dir)?;
        let storage = Self(Arc::new(Inner {
            data,
            grants: Mutex::default(),
            search_generation: AtomicU64::new(0),
            verified: Mutex::default(),
            draft_io: Mutex::default(),
            settings_io: Mutex::default(),
            recent_io: Mutex::default(),
            paths: Mutex::default(),
            writes: Mutex::default(),
        }));
        storage.restore_grants()?;
        Ok(storage)
    }

    fn writes(&self) -> Result<MutexGuard<'_, history::WriteState>> {
        self.0
            .writes
            .lock()
            .map_err(|_| "存储服务繁忙，请重新启动栖页".into())
    }

    // Lock both names for a rename, always in the same order. Waiting for
    // one document never holds the registry lock or blocks unrelated paths.
    fn coordinate<T>(&self, paths: &[&Path], task: impl FnOnce() -> Result<T>) -> Result<T> {
        let mut keys: Vec<PathBuf> = paths
            .iter()
            .map(|path| {
                #[cfg(windows)]
                {
                    PathBuf::from(path.to_string_lossy().to_lowercase())
                }
                #[cfg(not(windows))]
                {
                    path.to_path_buf()
                }
            })
            .collect();
        keys.sort_unstable();
        keys.dedup();
        let locks: Vec<_> = {
            let mut registry = self.0.paths.lock().map_err(|_| "文件写入队列不可用")?;
            registry.retain(|_, lock| lock.strong_count() > 0);
            keys.into_iter()
                .map(|key| {
                    let slot = registry.entry(key).or_default();
                    slot.upgrade().unwrap_or_else(|| {
                        let lock = Arc::new(Mutex::new(()));
                        *slot = Arc::downgrade(&lock);
                        lock
                    })
                })
                .collect()
        };
        let _guards = locks
            .iter()
            .map(|lock| lock.lock().map_err(|_| "文件写入任务异常"))
            .collect::<std::result::Result<Vec<_>, _>>()?;
        task()
    }
}

// Use the runtime's blocking pool, not the WebView/main thread or the
// asynchronous I/O workers. This also isolates slow removable volumes.
async fn run<T, F>(state: State<'_, Storage>, task: F) -> Result<T>
where
    T: Send + 'static,
    F: FnOnce(Storage) -> Result<T> + Send + 'static,
{
    let storage = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || task(storage))
        .await
        .map_err(|e| format!("存储任务中断，{e}"))?
}

#[tauri::command]
pub async fn read_file(state: State<'_, Storage>, path: String) -> Result<Document> {
    run(state, move |s| s.read(Path::new(&path))).await
}

/// Binary transport for long documents: UTF-8 JSON header, one LF, then
/// unescaped LF-normalized UTF-8 Markdown. The JSON API remains available.
#[tauri::command]
pub async fn read_file_bytes(
    state: State<'_, Storage>,
    path: String,
) -> Result<tauri::ipc::Response> {
    run(state, move |s| s.read(Path::new(&path))?.into_bytes())
        .await
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn save_file(
    state: State<'_, Storage>,
    path: String,
    text: String,
    version: Option<String>,
    bom: Option<bool>,
    eol: Option<Eol>,
    force: Option<bool>,
) -> Result<Saved> {
    run(state, move |s| {
        s.save(
            Path::new(&path),
            &text,
            version.as_deref(),
            bom,
            eol,
            force.unwrap_or(false),
        )
    })
    .await
}

#[tauri::command]
pub async fn check_file(
    state: State<'_, Storage>,
    path: String,
    version: String,
    quick: Option<bool>,
) -> Result<&'static str> {
    run(state, move |s| {
        s.check(Path::new(&path), &version, quick.unwrap_or(false))
    })
    .await
}

#[tauri::command]
pub async fn list_folder(state: State<'_, Storage>, path: String) -> Result<Vec<Entry>> {
    run(state, move |s| s.folder(Path::new(&path))).await
}

#[tauri::command]
pub async fn search_folder(
    state: State<'_, Storage>,
    path: String,
    query: String,
    case_sensitive: Option<bool>,
) -> Result<search::SearchResults> {
    // Issue the generation before entering the blocking pool. Its workers
    // need not start in submission order.
    let generation = state.start_search();
    run(state, move |s| {
        s.search(
            Path::new(&path),
            &query,
            case_sensitive.unwrap_or(false),
            generation,
        )
    })
    .await
}

#[tauri::command]
pub async fn rename_file(state: State<'_, Storage>, path: String, name: String) -> Result<String> {
    run(state, move |s| s.rename(Path::new(&path), &name)).await
}

#[tauri::command]
pub async fn get_recent(state: State<'_, Storage>) -> Result<Vec<Entry>> {
    run(state, |s| s.recent()).await
}

#[tauri::command]
pub async fn clear_recent(state: State<'_, Storage>) -> Result<()> {
    run(state, |s| s.clear_recent()).await
}

#[tauri::command]
pub async fn load_settings(state: State<'_, Storage>) -> Result<Value> {
    run(state, |s| s.settings()).await
}

#[tauri::command]
pub async fn save_settings(state: State<'_, Storage>, settings: Value) -> Result<()> {
    run(state, move |s| s.save_settings(&settings)).await
}

#[tauri::command]
pub async fn list_drafts(state: State<'_, Storage>) -> Result<Vec<Draft>> {
    run(state, |s| s.drafts()).await
}

/// Enumerate just the recovery keys. Loading one document at a time avoids
/// packing every open manuscript into a single startup IPC message.
#[tauri::command]
pub async fn list_draft_ids(state: State<'_, Storage>) -> Result<Vec<String>> {
    run(state, |s| s.draft_ids()).await
}

#[tauri::command]
pub async fn read_draft(state: State<'_, Storage>, id: String) -> Result<Draft> {
    run(state, move |s| s.draft(&id)).await
}

#[tauri::command]
pub async fn save_draft(
    state: State<'_, Storage>,
    id: String,
    path: Option<String>,
    text: String,
    version: Option<String>,
    bom: Option<bool>,
    eol: Option<Eol>,
) -> Result<()> {
    run(state, move |s| {
        s.save_draft(Draft {
            id,
            path,
            text,
            version,
            modified: disk::now(),
            bom,
            eol,
        })
    })
    .await
}

#[tauri::command]
pub async fn remove_draft(state: State<'_, Storage>, id: String) -> Result<()> {
    run(state, move |s| s.remove_draft(&id)).await
}

#[tauri::command]
pub async fn save_image(
    state: State<'_, Storage>,
    path: String,
    data_url: String,
) -> Result<String> {
    run(state, move |s| s.save_image(Path::new(&path), &data_url)).await
}

#[tauri::command]
pub async fn read_image(state: State<'_, Storage>, path: String, src: String) -> Result<String> {
    run(state, move |s| s.read_image(Path::new(&path), &src)).await
}

/// Binary preview transport. One ASCII image MIME, LF, unmodified raster bytes.
#[tauri::command]
pub async fn read_image_bytes(
    state: State<'_, Storage>,
    path: String,
    src: String,
) -> Result<tauri::ipc::Response> {
    run(state, move |s| {
        s.image_source(Path::new(&path), &src)?.into_bytes()
    })
    .await
    .map(tauri::ipc::Response::new)
}

/// Check embedded data URIs before offscreen export/printing can cause the
/// system browser to allocate a full raster.
#[tauri::command]
pub async fn validate_image_data(data_url: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || images::validate_data(&data_url))
        .await
        .unwrap_or(false)
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum AssetKind {
    Image,
    Document,
}

#[derive(Serialize, Default)]
pub struct AssetStatus {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    extension: Option<&'static str>,
}

#[tauri::command]
pub async fn check_asset(
    state: State<'_, Storage>,
    path: String,
    src: String,
    kind: AssetKind,
) -> Result<AssetStatus> {
    static PROBES: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let _permit = PROBES.acquire().await.map_err(|_| "图片读取服务不可用")?;
    run(state, move |s| {
        Ok(s.probe(Path::new(&path), &src, kind).unwrap_or_default())
    })
    .await
}

#[tauri::command]
pub async fn list_history(state: State<'_, Storage>, path: String) -> Result<Vec<Snapshot>> {
    run(state, move |s| s.history(Path::new(&path))).await
}

#[tauri::command]
pub async fn read_history(state: State<'_, Storage>, path: String, id: String) -> Result<String> {
    run(state, move |s| s.read_history(Path::new(&path), &id)).await
}

#[tauri::command]
pub async fn clear_history(state: State<'_, Storage>, path: Option<String>) -> Result<()> {
    run(state, move |s| {
        s.clear_history(path.as_deref().map(Path::new))
    })
    .await
}
