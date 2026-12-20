use super::{
    access::{self, valid_name},
    disk, local, AssetKind, AssetStatus, Result, Storage, DENIED, MAX_DOCUMENT, MIB,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use percent_encoding::percent_decode_str;
use std::{
    fs,
    path::{Path, PathBuf},
};

pub(crate) const MAX_IMAGE: usize = 16 * MIB;
pub(crate) const IMAGES: &[&str] = &["png", "jpg", "jpeg", "jpe", "webp", "gif", "avif", "bmp"];

// Bind a native selection to the actual local file, not a mutable pathname.
// The drag queue holds these bounded handles, never the decoded image data.
#[derive(Debug)]
pub(crate) struct ImageSource {
    file: fs::File,
    size: usize,
}

impl ImageSource {
    pub(crate) fn selected(path: &Path) -> Result<Self> {
        let raw = disk::str_path(path)?;
        if raw.starts_with(r"\\") || raw.starts_with("//") || raw.contains("://") {
            return Err("请选择本地图片文件".into());
        }
        let path = std::path::absolute(path).map_err(disk::error)?;
        access::validate(&path, true)?;
        image_extension(&path)?;
        let parent = disk::parent(&path)?;
        let folder = local::Folder::new(parent, parent)?;
        Self::in_folder(&path, &folder)
    }

    fn in_folder(path: &Path, folder: &local::Folder) -> Result<Self> {
        let meta = fs::symlink_metadata(path).map_err(disk::error)?;
        if !meta.is_file() || !folder.includes(&meta) {
            return Err("请使用本地可用的普通图片文件".into());
        }
        let (file, size) = disk::open(path, MAX_IMAGE, Some(folder))?;
        Ok(Self { file, size })
    }

    pub(crate) fn data_url(self) -> Result<String> {
        let bytes = self.contents()?;
        let (_, mime) = raster(&bytes)?;
        let mut url = String::with_capacity(32 + bytes.len().div_ceil(3) * 4);
        url.push_str("data:image/");
        url.push_str(mime);
        url.push_str(";base64,");
        STANDARD.encode_string(bytes, &mut url);
        Ok(url)
    }

    pub(super) fn into_bytes(self) -> Result<Vec<u8>> {
        raster_frame(self.contents()?, None)
    }

    pub(crate) fn contents(self) -> Result<Vec<u8>> {
        disk::read_buffer(&self.file, self.size, MAX_IMAGE, 32)
    }
}

pub(crate) fn raster_frame(bytes: Vec<u8>, declared: Option<&str>) -> Result<Vec<u8>> {
    let (_, mime) = raster(&bytes)?;
    let content_type = format!("image/{mime}");
    if let Some(declared) = declared {
        if declared != "application/octet-stream"
            && declared != content_type
            && !(declared == "image/jpg" && mime == "jpeg")
        {
            return Err("图片响应类型与文件内容不一致".into());
        }
    }
    Ok(disk::frame(bytes, content_type.as_bytes()))
}

fn image_extension(path: &Path) -> Result<()> {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !IMAGES.contains(&ext.as_str()) {
        return Err("请引用本地图片文件".into());
    }
    Ok(())
}

// Only send raster bytes to the webview with a fixed MIME type. Never infer
// active content (HTML, SVG, scripts) from an untrusted filename or data URI.
pub(crate) fn raster(bytes: &[u8]) -> Result<(&'static str, &'static str)> {
    if bytes.len() > MAX_IMAGE {
        return Err("图片超过 16 MiB 上限".into());
    }
    let kind = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        ("png", "png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        ("jpg", "jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        ("gif", "gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        ("webp", "webp")
    } else if matches!(bytes.get(4..12), Some(b"ftypavif" | b"ftypavis")) {
        ("avif", "avif")
    } else if bytes.starts_with(b"BM") && bytes.len() >= 26 {
        ("bmp", "bmp")
    } else {
        return Err("不支持此图片格式，请使用 PNG、JPEG、GIF、WebP、AVIF 或 BMP".into());
    };
    super::sizes::inspect(kind.0, bytes).map_err(str::to_owned)?;
    Ok(kind)
}

fn asset_path(
    root: &Path,
    parent: &Path,
    src: &str,
    folder: &local::Folder,
    kind: AssetKind,
) -> Result<PathBuf> {
    if src.len() > 4096 {
        return Err(DENIED.into());
    }
    let raw = src.split(['?', '#']).next().unwrap_or_default();
    let relative = percent_decode_str(raw)
        .decode_utf8()
        .map_err(|_| "图片路径不是有效的 UTF-8 字符串")?
        .replace('\\', "/");
    if relative.starts_with('/')
        || relative.ends_with('/')
        || relative.is_empty()
        || relative
            .split('/')
            .next()
            .is_some_and(|part| part.contains(':'))
    {
        return Err(DENIED.into());
    }
    let mut path = parent.to_owned();
    for part in relative.split('/') {
        match part {
            "" | "." => (),
            ".." if path != root => {
                path.pop();
            }
            segment if valid_name(segment) => path.push(segment),
            _ => return Err(DENIED.into()),
        }
    }
    match kind {
        AssetKind::Image => image_extension(&path)?,
        AssetKind::Document if !access::markdown(&path) => return Err(DENIED.into()),
        AssetKind::Document => (),
    }
    // Reject symlinks (including parent directories) before resolving a
    // possibly remote target. Canonicalize as a second check for junctions.
    let mut cursor = root.to_owned();
    for part in path.strip_prefix(root).map_err(|_| DENIED)? {
        cursor.push(part);
        if !folder.includes(&fs::symlink_metadata(&cursor).map_err(disk::error)?) {
            return Err(DENIED.into());
        }
    }
    let real = disk::canonical(&path)?;
    if !real.starts_with(root) || !real.is_file() {
        return Err(DENIED.into());
    }
    Ok(real)
}

pub(crate) fn decode_image(data_url: &str) -> Result<Vec<u8>> {
    let (header, encoded) = data_url.split_once(',').ok_or("图片数据不完整")?;
    if !header.starts_with("data:image/") || !header.ends_with(";base64") {
        return Err("需要 Base64 格式的图片数据".into());
    }
    if encoded.len() > MAX_IMAGE.div_ceil(3) * 4 {
        return Err("图片超过 16 MiB 上限".into());
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| "图片数据无效")?;
    if bytes.len() > MAX_IMAGE {
        return Err("图片超过 16 MiB 上限".into());
    }
    Ok(bytes)
}

pub(super) fn validate_data(data_url: &str) -> bool {
    if data_url.len() > MAX_IMAGE.div_ceil(3) * 4 + 64 {
        return false;
    }
    let Ok(bytes) = decode_image(data_url) else {
        return false;
    };
    let Ok((_, actual)) = raster(&bytes) else {
        return false;
    };
    let Some((header, _)) = data_url.split_once(',') else {
        return false;
    };
    header.eq_ignore_ascii_case(&format!("data:image/{actual};base64"))
}

impl Storage {
    pub(super) fn save_image(&self, doc: &Path, data_url: &str) -> Result<String> {
        let bytes = decode_image(data_url)?;
        let (extension, _) = raster(&bytes)?;
        let name = format!("folby-{}.{extension}", &disk::hash(&bytes)[..24]);
        self.check_grant(doc, false)?;
        let parent = disk::parent(doc)?;
        let local = local::Folder::new(parent, parent)?;
        let asset = parent.join("assets").join(&name);
        self.coordinate(&[doc, &asset], || {
            let doc = self.document(doc)?;
            let dir = disk::directory(disk::parent(&doc)?, "assets")?;
            let path = dir.join(&name);
            if path.try_exists().map_err(disk::error)? {
                if !local.includes(&fs::symlink_metadata(&path).map_err(disk::error)?)
                    || disk::canonical(&path)? != path
                    || disk::read_local(&path, MAX_IMAGE, &local)? != bytes
                {
                    return Err("图片目录中已存在同名文件".into());
                }
            } else {
                disk::replace(&path, &bytes, false, || {
                    if disk::canonical(&dir)? != dir {
                        return Err(DENIED.into());
                    }
                    Ok(())
                })?;
            }
            Ok(format!("{}/{name}", disk::name(&dir)?))
        })
    }

    pub(super) fn read_image(&self, doc: &Path, src: &str) -> Result<String> {
        self.image_source(doc, src)?.data_url()
    }

    pub(crate) fn image_source(&self, doc: &Path, src: &str) -> Result<ImageSource> {
        let (path, folder) = self.reference(doc, src, AssetKind::Image)?;
        ImageSource::in_folder(&path, &folder)
    }

    fn reference(
        &self,
        doc: &Path,
        src: &str,
        kind: AssetKind,
    ) -> Result<(PathBuf, local::Folder)> {
        self.check_grant(doc, false)?;
        let root = self.image_root(doc)?;
        let parent = disk::parent(doc)?;
        let folder = local::Folder::new(parent, parent)?;
        let doc = self.document(doc)?;
        let path = asset_path(&root, disk::parent(&doc)?, src, &folder, kind)?;
        Ok((path, folder))
    }

    /// A probe conveys neither contents nor permission to open a sibling.
    /// For an image use the verified file type, never the supplied extension.
    pub(super) fn probe(&self, doc: &Path, src: &str, kind: AssetKind) -> Result<AssetStatus> {
        let extension = match kind {
            AssetKind::Image => {
                let bytes = self.image_source(doc, src)?.contents()?;
                Some(raster(&bytes)?.0)
            }
            AssetKind::Document => {
                use std::io::Read;
                let (path, folder) = self.reference(doc, src, kind)?;
                let (mut file, _) = disk::open(&path, MAX_DOCUMENT, Some(&folder))?;
                // Reading a single byte also detects a Windows range lock.
                let _ = file.read(&mut [0u8; 1]).map_err(disk::error)?;
                None
            }
        };
        Ok(AssetStatus {
            ok: true,
            extension,
        })
    }
}
