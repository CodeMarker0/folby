use rfd::AsyncFileDialog;
use serde::Serialize;
use std::{
    collections::VecDeque,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use uuid::Uuid;

use crate::storage::{ImageSource, Storage, IMAGES};
pub(crate) mod bundle;
#[cfg(test)]
mod tests;

type Response<T> = Result<T, String>;
pub struct NativeData(pub PathBuf);

type Notebook = (
    &'static str,
    &'static str,
    &'static [(&'static str, &'static [u8])],
);
include!(concat!(env!("OUT_DIR"), "/locales.rs"));

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Locale {
    Zh,
    Pack(usize),
}

impl Locale {
    pub(crate) fn parse(tag: Option<&str>) -> Self {
        let Some(tag) = tag else { return Self::Zh };
        let mut parts = tag.split(['-', '_']);
        let language = parts.next().unwrap_or_default().to_ascii_lowercase();
        let index = if language == "zh" {
            let variant = parts.next().unwrap_or_default().to_ascii_lowercase();
            if !matches!(variant.as_str(), "hant" | "tw" | "hk" | "mo") {
                return Self::Zh;
            }
            NOTEBOOKS.iter().position(|(code, ..)| *code == "zh-TW")
        } else {
            NOTEBOOKS
                .iter()
                .position(|(code, ..)| code.split('-').next() == Some(language.as_str()))
        };
        Self::Pack(index.unwrap_or(0))
    }

    pub(crate) fn text(self, key: &'static str) -> &'static str {
        match self {
            Self::Zh => key,
            Self::Pack(i) => native_label(i, key),
        }
    }
}

#[tauri::command]
pub fn set_native_locale(app: AppHandle, locale: Option<String>) -> Response<()> {
    #[cfg(target_os = "macos")]
    {
        let lang = Locale::parse(locale.as_deref());
        let menu = crate::macos::localized_menu(&app, lang).map_err(|_| "无法更新应用菜单")?;
        app.set_menu(menu).map_err(|_| "无法更新应用菜单")?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, locale);
    Ok(())
}

#[derive(Clone, Default)]
pub struct LaunchQueue(Arc<Queue>);

#[derive(Default)]
struct Queue {
    pending: Mutex<Vec<PathBuf>>,
    images: Mutex<VecDeque<Ticket>>,
    decoding: Mutex<()>,
}

struct Ticket {
    token: String,
    source: ImageSource,
    expires: Instant,
}

const QUEUE_LIMIT: usize = 64;
const TICKET_LIFETIME: Duration = Duration::from_secs(15 * 60);
const DOCUMENTS: &[&str] = &["md", "markdown", "mdown", "mkd", "mkdn", "mdx", "txt"];

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Response<T> + Send + 'static,
) -> Response<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("文件操作中断，{e}"))?
}

pub fn data_root(app: &AppHandle) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let exe = std::env::current_exe()?;
    if exe.with_extension("portable").is_file() {
        return Ok(exe.with_file_name("FolbyData"));
    }
    Ok(app.path().app_local_data_dir()?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Incoming {
    path: String,
    is_dir: bool,
    image: Option<String>,
    error: Option<String>,
}

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

impl LaunchQueue {
    fn append(&self, paths: impl Iterator<Item = PathBuf>) {
        if let Ok(mut pending) = self.0.pending.lock() {
            // A single extra item signals overflow. No stat, image decoding,
            // or potentially remote filesystem work on the window event loop.
            let remaining = (QUEUE_LIMIT + 1).saturating_sub(pending.len());
            pending.extend(paths.take(remaining));
        }
    }

    fn ticket(&self, path: &Path) -> Response<String> {
        let source = ImageSource::selected(path)?;
        let mut images = self.0.images.lock().map_err(|_| "图片队列不可用")?;
        images.retain(|item| item.expires > Instant::now());
        if images.len() >= QUEUE_LIMIT {
            return Err("待插入图片过多，请稍后重试".into());
        }
        let token = Uuid::new_v4().to_string();
        images.push_back(Ticket {
            token: token.clone(),
            source,
            expires: Instant::now() + TICKET_LIFETIME,
        });
        Ok(token)
    }

    fn consume(&self, token: &str) -> Response<String> {
        let _guard = self.0.decoding.lock().map_err(|_| "图片读取服务不可用")?;
        let source = {
            let mut images = self.0.images.lock().map_err(|_| "图片队列不可用")?;
            images.retain(|item| item.expires > Instant::now());
            let index = images
                .iter()
                .position(|item| item.token == token)
                .ok_or("图片已失效，请重新拖入")?;
            images.remove(index).ok_or("图片已失效")?.source
        };
        source.data_url()
    }

    fn drain(&self, storage: &Storage) -> Response<Vec<Incoming>> {
        let paths = std::mem::take(&mut *self.0.pending.lock().map_err(|_| "无法读取文件列表")?);
        let overflow = paths.len() > QUEUE_LIMIT;
        let mut files = Vec::with_capacity(paths.len());
        for path in paths.into_iter().take(QUEUE_LIMIT) {
            let mut item = Incoming {
                path: path.to_string_lossy().into_owned(),
                is_dir: false,
                image: None,
                error: None,
            };
            if IMAGES.contains(&extension(&path).as_str()) {
                match self.ticket(&path) {
                    Ok(token) => item.image = Some(token),
                    Err(e) => item.error = Some(e),
                }
            } else {
                match storage.grant(&path) {
                    Ok(p) => {
                        item.is_dir = Path::new(&p).is_dir();
                        item.path = p;
                    }
                    Err(e) => item.error = Some(e),
                }
            }
            files.push(item);
        }
        if overflow {
            files.push(Incoming {
                path: String::new(),
                is_dir: false,
                image: None,
                error: Some(format!("一次最多打开 {QUEUE_LIMIT} 项，其余项目请分批打开")),
            });
        }
        Ok(files)
    }
}

// Initial shell arguments may arrive before the page subscribes to events.
pub fn enqueue(app: &AppHandle, paths: impl Iterator<Item = PathBuf>) {
    let Some(queue) = app.try_state::<LaunchQueue>() else {
        return;
    };
    queue.append(paths);
    let _ = app.emit("incoming", ());
}

#[tauri::command]
pub async fn launch_files(
    queue: State<'_, LaunchQueue>,
    state: State<'_, Storage>,
) -> Response<Vec<Incoming>> {
    let queue = queue.inner().clone();
    let state = state.inner().clone();
    blocking(move || queue.drain(&state)).await
}

#[tauri::command]
pub async fn take_image(queue: State<'_, LaunchQueue>, token: String) -> Response<String> {
    let queue = queue.inner().clone();
    blocking(move || queue.consume(&token)).await
}

#[tauri::command]
pub async fn pick(
    state: State<'_, Storage>,
    window: WebviewWindow,
    folder: bool,
    locale: Option<String>,
) -> Response<Vec<String>> {
    let picker = AsyncFileDialog::new().set_parent(&window);
    let lang = Locale::parse(locale.as_deref());
    let chosen: Vec<_> = if folder {
        picker
            .set_title(lang.text("打开文件夹"))
            .pick_folder()
            .await
            .into_iter()
            .collect()
    } else {
        picker
            .set_title(lang.text("打开文稿"))
            .add_filter(lang.text("Markdown 和纯文本"), DOCUMENTS)
            .pick_files()
            .await
            .unwrap_or_default()
    };
    let state = state.inner().clone();
    blocking(move || chosen.iter().map(|f| state.grant(f.path())).collect()).await
}

#[tauri::command]
pub async fn pick_image(window: WebviewWindow, locale: Option<String>) -> Response<Option<String>> {
    let lang = Locale::parse(locale.as_deref());
    let Some(file) = AsyncFileDialog::new()
        .set_parent(&window)
        .set_title(lang.text("插入图片"))
        .add_filter(lang.text("图片"), IMAGES)
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path().to_owned();
    blocking(move || ImageSource::selected(&path)?.data_url().map(Some)).await
}

fn file_dialog(
    window: &WebviewWindow,
    state: &Storage,
    name: String,
    dir: Option<String>,
) -> AsyncFileDialog {
    let mut picker = AsyncFileDialog::new().set_parent(window);
    if let Some(root) = dir.and_then(|p| state.authorized(Path::new(&p)).ok()) {
        // Keep a first-time author's own manuscripts out of application data.
        if root.starts_with(&window.state::<NativeData>().0) {
            if let Ok(documents) = window.path().document_dir() {
                picker = picker.set_directory(documents);
            }
        } else if root.is_dir() {
            picker = picker.set_directory(root);
        } else if let Some(parent) = root.parent() {
            picker = picker.set_directory(parent);
        }
    }
    if !name.contains(['/', '\\', ':']) {
        picker = picker.set_file_name(name);
    }
    picker
}

#[tauri::command]
pub async fn pick_save(
    state: State<'_, Storage>,
    window: WebviewWindow,
    name: String,
    dir: Option<String>,
    locale: Option<String>,
) -> Response<Option<String>> {
    let lang = Locale::parse(locale.as_deref());
    let chosen = file_dialog(&window, &state, name, dir)
        .set_title(lang.text("保存文稿"))
        .add_filter(
            "Markdown",
            &["md", "markdown", "mdown", "mkd", "mkdn", "mdx"],
        )
        .add_filter(lang.text("纯文本"), &["txt"])
        .save_file()
        .await;
    let state = state.inner().clone();
    blocking(move || chosen.map(|f| state.grant(f.path())).transpose()).await
}

// HTML output never grants a general file capability to the renderer.
#[tauri::command]
pub async fn publish_html(
    state: State<'_, Storage>,
    window: WebviewWindow,
    name: String,
    dir: Option<String>,
    html: String,
    locale: Option<String>,
) -> Response<Option<String>> {
    let lang = Locale::parse(locale.as_deref());
    let Some(file) = file_dialog(&window, &state, name, dir)
        .set_title(lang.text("导出 HTML"))
        .add_filter(lang.text("网页"), &["html", "htm"])
        .save_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path().to_owned();
    if !matches!(extension(&path).as_str(), "html" | "htm") {
        return Err("请选择 .html 或 .htm 文件".into());
    }
    blocking(move || {
        crate::storage::write_export(
            &path,
            |file| {
                file.write_all(html.as_bytes())
                    .map_err(|_| "无法写入导出文件".to_owned())
            },
            || Ok(()),
        )
        .map(Some)
    })
    .await
}

#[tauri::command]
pub async fn reveal(state: State<'_, Storage>, path: String) -> Response<()> {
    let path = state.authorized(Path::new(&path))?;
    let dir = if path.is_dir() {
        path.as_path()
    } else {
        path.parent().ok_or("文件夹不可用")?
    };
    open::that_detached(dir).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browse(href: String) -> Response<()> {
    let url = url::Url::parse(&href).map_err(|_| "链接无效")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("只支持打开 HTTP 或 HTTPS 网页".into());
    }
    open::that_detached(url.as_str()).map_err(|e| e.to_string())
}

macro_rules! example {
    ($file:literal) => {
        example!("examples", $file)
    };
    ($directory:literal, $file:literal) => {
        (
            $file,
            include_bytes!(concat!("../../", $directory, "/", $file)) as &[u8],
        )
    };
}

const SAMPLES: &[(&str, &[u8])] = &[
    example!("湖上清晨.md"),
    example!("插图/湖上.webp"),
    example!("语法速查.md"),
    example!("写作指南.md"),
    example!("阅读清单.md"),
    example!("写作模板/每日回顾.md"),
    example!("写作模板/会议纪要.md"),
];

const LAKE: (&str, &[u8]) = (
    "assets/lake.webp",
    include_bytes!("../../examples/插图/湖上.webp"),
);
const SAMPLES_EN: &[(&str, &[u8])] = &[
    example!("examples-en", "Morning Lake.md"),
    example!("examples-en", "Writing Guide.md"),
    example!("examples-en", "Markdown Guide.md"),
    example!("examples-en", "Reading List.md"),
    example!("examples-en", "Templates/Daily Notes.md"),
    example!("examples-en", "Templates/Meeting Notes.md"),
    LAKE,
];
const SAMPLES_JA: &[(&str, &[u8])] = &[
    example!("examples-ja", "湖の朝.md"),
    example!("examples-ja", "執筆ガイド.md"),
    example!("examples-ja", "書式一覧.md"),
    example!("examples-ja", "読書リスト.md"),
    example!("examples-ja", "テンプレート/日記.md"),
    example!("examples-ja", "テンプレート/議事録.md"),
    LAKE,
];

#[tauri::command]
pub async fn starter_folder(
    data: State<'_, NativeData>,
    state: State<'_, Storage>,
    locale: Option<String>,
) -> Response<String> {
    let base = data.0.clone();
    let state = state.inner().clone();
    blocking(move || samples(&base, &state, Locale::parse(locale.as_deref()))).await
}

pub(crate) fn is_notebook_folder(name: &str) -> bool {
    name == "Folby 手记" || NOTEBOOKS.iter().any(|(_, folder, _)| *folder == name)
}

fn samples(base: &Path, state: &Storage, lang: Locale) -> Response<String> {
    let (folder, files) = match lang {
        Locale::Zh => ("Folby 手记", SAMPLES),
        Locale::Pack(i) => (NOTEBOOKS[i].1, NOTEBOOKS[i].2),
    };
    let root = base.join(folder);
    if !root.try_exists().map_err(|e| e.to_string())? {
        let tmp = tempfile::tempdir_in(base).map_err(|e| e.to_string())?;
        for (name, bytes) in files {
            let path = tmp.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
            fs::write(&path, bytes).map_err(|e| e.to_string())?;
        }
        fs::rename(tmp.path(), &root).map_err(|e| e.to_string())?;
    }
    state.grant_examples(&root)
}
