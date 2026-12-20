//! Explicit image transfers only. Rendering Markdown never invokes either
//! command. No client, credentials, cookies or remote response is persisted.
mod network;
mod response;
#[cfg(test)]
mod tests;

use crate::storage::{self, Storage, MAX_IMAGE};
use reqwest::{
    header::{self, HeaderValue},
    multipart::{Form, Part},
    Client, Response,
};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};
use tauri::State;
use tokio::sync::Semaphore;
use url::Url;
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;
const TIMEOUT: &str = "图片传输超时，请检查服务地址或网络";
const BUSY: &str = "图片传输任务较多，请稍后重试";
const NETWORK: &str = "图片服务连接失败，请检查服务地址、证书和网络";
const BAD_IMAGE: &str = "图片格式不受支持或文件不完整";
const MAX_REPLY: usize = 256 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(25);
const OVERALL_TIMEOUT: Duration = Duration::from_secs(35);
static TRANSFERS: Semaphore = Semaphore::const_new(2);

#[derive(Deserialize, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum Provider {
    Multipart,
    Picgo,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Source {
    Local {
        path: String,
        src: String,
    },
    Data {
        #[serde(rename = "dataUrl")]
        data_url: String,
    },
}

// Intentionally not Debug or Serialize: both endpoint and token can be
// sensitive. Never propagate raw reqwest errors or server-provided messages.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UploadRequest {
    kind: Provider,
    endpoint: String,
    field: Option<String>,
    token: Option<String>,
    url_path: Option<String>,
    source: Source,
}

#[derive(Serialize)]
pub struct Uploaded {
    url: String,
}

struct Raster {
    bytes: Vec<u8>,
    extension: &'static str,
    mime: &'static str,
}

impl Raster {
    fn checked(bytes: Vec<u8>) -> Result<Self> {
        let (extension, mime) = storage::raster(&bytes)?;
        Ok(Self {
            bytes,
            extension,
            mime,
        })
    }

    fn prepare(state: Storage, source: Source) -> Result<Self> {
        let bytes = match source {
            Source::Local { path, src } => {
                // This is the only route from a path to an upload. Reuse the
                // authorized, local-only Markdown preview scope, never a
                // renderer-selected absolute filesystem path.
                state.image_source(Path::new(&path), &src)?.contents()?
            }
            Source::Data { data_url } => storage::decode_image(&data_url)?,
        };
        Self::checked(bytes)
    }
}

fn auth(token: &str) -> Result<Option<HeaderValue>> {
    if token.is_empty() {
        return Ok(None);
    }
    if token.len() > 4096 || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("请只填写令牌本身，不包含 Bearer 前缀或空格".into());
    }
    let mut header =
        HeaderValue::from_str(&format!("Bearer {token}")).map_err(|_| "令牌格式无效")?;
    header.set_sensitive(true);
    Ok(Some(header))
}

fn form_field(provider: Provider, field: Option<String>) -> Result<String> {
    if provider == Provider::Picgo {
        return Ok("files".into());
    }
    let name = field
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "file".into());
    if name.len() > 80
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.' | b'[' | b']'))
    {
        return Err("图片字段名只支持字母、数字、下划线、点、短横线和方括号".into());
    }
    Ok(name)
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        TIMEOUT.into()
    } else {
        NETWORK.into()
    }
}

fn status(response: &Response) -> Result<()> {
    match response.status().as_u16() {
        200..=299 => Ok(()),
        300..=399 => Err("服务返回了重定向，请直接填写最终地址".into()),
        401 | 403 => Err("图片服务拒绝访问，请检查令牌和权限".into()),
        404 => Err("找不到图片或服务接口，请核对地址".into()),
        413 => Err("图片超过服务允许的大小".into()),
        429 => Err("服务请求过于频繁，请稍后重试".into()),
        _ => Err("图片服务请求失败，请检查配置或稍后重试".into()),
    }
}

async fn limited(mut response: Response, limit: usize) -> Result<Vec<u8>> {
    if response
        .headers()
        .get(header::CONTENT_ENCODING)
        .is_some_and(|v| !v.as_bytes().eq_ignore_ascii_case(b"identity"))
    {
        return Err("不接受压缩编码的图片服务响应".into());
    }
    let too_large = if limit == MAX_IMAGE {
        "图片超过 16 MiB 上限"
    } else {
        "图床响应过大"
    };
    let expected = response.content_length().unwrap_or_default();
    if expected > limit as u64 {
        return Err(too_large.into());
    }
    let mut result = Vec::with_capacity((expected as usize).min(256 * 1024));
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if chunk.len() > limit - result.len() {
            return Err(too_large.into());
        }
        result.extend_from_slice(&chunk);
    }
    Ok(result)
}

async fn post(
    client: Client,
    target: Url,
    image: Raster,
    field: String,
    token: &str,
) -> Result<Vec<u8>> {
    // PicGo Desktop 2.4+ accepts the same multipart byte payload in field
    // "files". Neither the local filename nor any path is sent to a server.
    let name = format!("folby-{}.{}", Uuid::new_v4().simple(), image.extension);
    let part = Part::bytes(image.bytes)
        .file_name(name)
        .mime_str(&format!("image/{}", image.mime))
        .map_err(|_| BAD_IMAGE)?;
    let mut request = client
        .post(target)
        .header(header::ACCEPT, "application/json")
        .header(header::ACCEPT_ENCODING, "identity")
        .multipart(Form::new().part(field, part));
    if let Some(value) = auth(token)? {
        request = request.header(header::AUTHORIZATION, value);
    }
    let response = request.send().await.map_err(network_error)?;
    status(&response)?;
    limited(response, MAX_REPLY).await
}

async fn upload(state: Storage, request: UploadRequest) -> Result<Uploaded> {
    let target = match request.kind {
        Provider::Picgo => network::picgo_url(&request.endpoint)?,
        Provider::Multipart => network::public_url(&request.endpoint)?,
    };
    let field = form_field(request.kind, request.field)?;
    let token = request.token.as_deref().unwrap_or_default();
    auth(token)?;
    let selector = if request.kind == Provider::Picgo {
        ""
    } else {
        request.url_path.as_deref().unwrap_or_default()
    };
    let selector = response::selector(selector)?;
    let image =
        tauri::async_runtime::spawn_blocking(move || Raster::prepare(state, request.source))
            .await
            .map_err(|_| "无法准备要上传的图片")??;
    let client = network::client(&target, REQUEST_TIMEOUT).await?;
    let body = post(client, target, image, field, token).await?;
    Ok(Uploaded {
        url: response::link(&body, &selector, token)?,
    })
}

#[tauri::command]
pub async fn upload_image(state: State<'_, Storage>, request: UploadRequest) -> Result<Uploaded> {
    let _permit = TRANSFERS.try_acquire().map_err(|_| BUSY)?;
    tokio::time::timeout(OVERALL_TIMEOUT, upload(state.inner().clone(), request))
        .await
        .map_err(|_| TIMEOUT)?
}

async fn fetch(client: Client, target: Url) -> Result<Vec<u8>> {
    let response = client
        .get(target)
        .header(
            header::ACCEPT,
            "image/png, image/jpeg, image/webp, image/gif, image/avif, image/bmp",
        )
        .header(header::ACCEPT_ENCODING, "identity")
        .send()
        .await
        .map_err(network_error)?;
    status(&response)?;
    let declared = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .map(|mime| mime.trim().to_ascii_lowercase());
    let image = Raster::checked(limited(response, MAX_IMAGE).await?)?;
    if let Some(mime) = declared {
        if mime != "application/octet-stream"
            && mime != format!("image/{}", image.mime)
            && !(mime == "image/jpg" && image.mime == "jpeg")
        {
            return Err("图片响应类型与文件内容不一致".into());
        }
    }
    storage::raster_frame(image.bytes)
}

#[tauri::command]
pub async fn fetch_remote_image(url: String) -> Result<tauri::ipc::Response> {
    let _permit = TRANSFERS.try_acquire().map_err(|_| BUSY)?;
    let target = network::public_url(&url)?;
    tokio::time::timeout(OVERALL_TIMEOUT, async {
        let client = network::client(&target, REQUEST_TIMEOUT).await?;
        fetch(client, target).await.map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|_| TIMEOUT)?
}
