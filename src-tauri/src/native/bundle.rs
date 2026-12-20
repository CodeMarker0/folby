//! Portable Markdown export. The renderer supplies rewritten Markdown and
//! relative asset references. It cannot specify the output path or any raw
//! ZIP member path. At most one image is held in memory at a time.

use super::{blocking, extension, file_dialog, Locale, Response};
use crate::storage::{self, Storage};
use serde::Deserialize;
use std::{
    collections::HashSet,
    fs::File,
    io::Write,
    path::Path,
    sync::{
        atomic::{AtomicU8, Ordering},
        Arc, Mutex,
    },
};
use tauri::{State, WebviewWindow};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

#[cfg(test)]
mod tests;

const MAX_COUNT: usize = 512;
const MAX_BYTES: usize = 256 * 1024 * 1024;
const MAX_TEXT: usize = 32 * 1024 * 1024;
const CANCELLED: &str = "BUNDLE_CANCELLED";
const INVALID_NAME: &str = "压缩包内的图片文件名无效";
const BAD_ZIP: &str = "无法写入导出文件";
const BUSY: &str = "已有文稿正在打包，请稍后重试";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    path: Option<String>,
    name: String,
    text: String,
    assets: Vec<Asset>,
    locale: Option<String>,
    job_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Asset {
    src: String,
    name: String,
}

const RUNNING: u8 = 0;
const STOPPED: u8 = 1;
const COMMITTING: u8 = 2;

struct Job {
    id: Option<String>,
    state: AtomicU8,
}

#[derive(Clone, Default)]
pub struct Exports(Arc<Mutex<Option<Arc<Job>>>>);

struct Active {
    owner: Exports,
    job: Arc<Job>,
}

impl Drop for Active {
    fn drop(&mut self) {
        if let Ok(mut slot) = self.owner.0.lock() {
            *slot = None;
        }
    }
}

impl Exports {
    fn start(&self, id: Option<String>) -> Response<Active> {
        if id
            .as_ref()
            .is_some_and(|s| s.is_empty() || s.len() > 128 || s.chars().any(char::is_control))
        {
            return Err("导出任务标识无效".into());
        }
        let mut slot = self.0.lock().map_err(|_| BUSY)?;
        if slot.is_some() {
            return Err(BUSY.into());
        }
        let job = Arc::new(Job {
            id,
            state: AtomicU8::new(RUNNING),
        });
        *slot = Some(job.clone());
        Ok(Active {
            owner: self.clone(),
            job,
        })
    }

    fn stop(&self, id: &str) -> bool {
        self.0.lock().is_ok_and(|slot| {
            slot.as_ref().is_some_and(|job| {
                job.id.as_deref() == Some(id)
                    && job
                        .state
                        .compare_exchange(RUNNING, STOPPED, Ordering::SeqCst, Ordering::SeqCst)
                        .is_ok()
            })
        })
    }
}

impl Active {
    fn check(&self) -> Response<()> {
        if self.job.state.load(Ordering::SeqCst) == STOPPED {
            Err(CANCELLED.into())
        } else {
            Ok(())
        }
    }

    fn commit(&self) -> Response<()> {
        // Last cancellation point, after fsync and before atomic replacement.
        self.job
            .state
            .compare_exchange(RUNNING, COMMITTING, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| ())
            .map_err(|_| CANCELLED.into())
    }
}

fn asset_extension(name: &str) -> Response<&str> {
    let (base, ext) = name.split_once('.').ok_or(INVALID_NAME)?;
    if base.is_empty()
        || name.len() > 128
        || !base
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        || !storage::IMAGES.contains(&ext)
    {
        return Err(INVALID_NAME.into());
    }
    let dos = base.to_ascii_uppercase();
    if matches!(dos.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || dos
            .strip_prefix("COM")
            .or_else(|| dos.strip_prefix("LPT"))
            .is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit())
    {
        return Err(INVALID_NAME.into());
    }
    Ok(if matches!(ext, "jpeg" | "jpe") {
        "jpg"
    } else {
        ext
    })
}

impl Request {
    fn validate(&self) -> Response<()> {
        if self.text.len() > MAX_TEXT {
            return Err("文档超过 32 MiB 上限".into());
        }
        if self.text.as_bytes().contains(&0) {
            return Err("无法保存含有空字符的文档".into());
        }
        if self.assets.len() > MAX_COUNT {
            return Err("一次最多打包 512 张图片".into());
        }
        if !self.assets.is_empty() && self.path.as_deref().is_none_or(str::is_empty) {
            return Err("请先保存文稿再打包本地图片".into());
        }
        let mut names = HashSet::new();
        for asset in &self.assets {
            asset_extension(&asset.name)?;
            if !names.insert(asset.name.to_ascii_lowercase()) {
                return Err("压缩包内有重复的图片文件名".into());
            }
        }
        Ok(())
    }
}

fn write_member(
    zip: &mut ZipWriter<&mut File>,
    name: &str,
    bytes: &[u8],
    task: &Active,
) -> Response<()> {
    task.check()?;
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    zip.start_file(name, options).map_err(|_| BAD_ZIP)?;
    for block in bytes.chunks(128 * 1024) {
        task.check()?;
        zip.write_all(block).map_err(|_| BAD_ZIP)?;
    }
    Ok(())
}

fn write_bundle(
    store: &Storage,
    req: &Request,
    target: &Path,
    task: &Active,
) -> Response<Option<String>> {
    if extension(target) != "zip" {
        return Err("请选择 .zip 文件".into());
    }
    if task.check().is_err() {
        return Ok(None);
    }
    let result = storage::write_export(
        target,
        |file| {
            let mut archive = ZipWriter::new(file);
            write_member(&mut archive, "article.md", req.text.as_bytes(), task)?;
            let mut total = 0;
            for asset in &req.assets {
                task.check()?;
                let doc = req.path.as_deref().ok_or("请先保存文稿再打包本地图片")?;
                let bytes = store.image_source(Path::new(doc), &asset.src)?.contents()?;
                let (format, _) = storage::raster(&bytes)?;
                if format != asset_extension(&asset.name)? {
                    return Err("图片格式已发生变化，请重新检查后打包".into());
                }
                total += bytes.len();
                if total > MAX_BYTES {
                    return Err("打包的图片总量不能超过 256 MiB".into());
                }
                write_member(
                    &mut archive,
                    &format!("assets/{}", asset.name),
                    &bytes,
                    task,
                )?;
            }
            task.check()?;
            archive.finish().map_err(|_| BAD_ZIP)?;
            Ok(())
        },
        || task.commit(),
    );
    match result {
        Err(err) if err == CANCELLED => Ok(None),
        other => other.map(Some),
    }
}

#[tauri::command]
pub fn cancel_bundle(jobs: State<'_, Exports>, job_id: String) -> bool {
    jobs.stop(&job_id)
}

#[tauri::command]
pub async fn export_bundle(
    jobs: State<'_, Exports>,
    state: State<'_, Storage>,
    window: WebviewWindow,
    request: Request,
) -> Response<Option<String>> {
    request.validate()?;
    let task = jobs.start(request.job_id.clone())?;
    let lang = Locale::parse(request.locale.as_deref());
    let Some(file) = file_dialog(&window, &state, request.name.clone(), request.path.clone())
        .set_title(lang.text(
            "打包 Markdown 与图片",
            "Export Markdown with Images",
            "Markdown と画像を書き出す",
        ))
        .add_filter(
            lang.text("ZIP 压缩包", "ZIP archive", "ZIP アーカイブ"),
            &["zip"],
        )
        .save_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path().to_owned();
    let store = state.inner().clone();
    blocking(move || write_bundle(&store, &request, &path, &task)).await
}
