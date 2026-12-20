use super::{disk, Document, Eol, Result, Saved, Storage, CONFLICT, MAX_DOCUMENT};
use std::{
    borrow::Cow,
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime},
};

const BOM: &[u8] = b"\xef\xbb\xbf";
const CACHE_LIFETIME: Duration = Duration::from_secs(60);
const CACHE_ENTRIES: usize = 256;
const BAD_ENCODING: &str = "文件不是有效的 UTF-8 文本，请转换编码后再打开";
const BINARY: &str = "文档中含有空字符，请检查是否为二进制文件或 UTF-16 编码";

#[derive(PartialEq, Eq)]
struct Stamp {
    size: u64,
    modified: Option<SystemTime>,
    created: Option<SystemTime>,
    #[cfg(unix)]
    identity: (u64, u64, i64, i64),
}

impl Stamp {
    fn new(meta: &fs::Metadata) -> Self {
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;
        Self {
            size: meta.len(),
            modified: meta.modified().ok(),
            created: meta.created().ok(),
            #[cfg(unix)]
            identity: (meta.dev(), meta.ino(), meta.ctime(), meta.ctime_nsec()),
        }
    }
}

pub(super) struct VerifiedFile {
    stamp: Stamp,
    version: String,
    checked: Instant,
}

pub(super) type VerifiedFiles = HashMap<PathBuf, VerifiedFile>;

impl Document {
    pub(super) fn into_bytes(self) -> Result<Vec<u8>> {
        #[derive(serde::Serialize)]
        struct Header {
            path: String,
            version: String,
            bom: bool,
            eol: Eol,
            modified: u64,
        }
        let Document {
            path,
            version,
            bom,
            eol,
            modified,
            text,
        } = self;
        let header = serde_json::to_vec(&Header {
            path,
            version,
            bom,
            eol,
            modified,
        })
        .map_err(|e| e.to_string())?;
        Ok(disk::frame(text.into_bytes(), &header))
    }
}

fn decode(bytes: &[u8]) -> Result<(&str, bool)> {
    let body = bytes.strip_prefix(BOM);
    let text = std::str::from_utf8(body.unwrap_or(bytes)).map_err(|_| BAD_ENCODING)?;
    if text.as_bytes().contains(&0) {
        return Err(BINARY.into());
    }
    Ok((text, body.is_some()))
}

pub(super) fn plain(bytes: Vec<u8>) -> Result<String> {
    Ok(decode_owned(bytes)?.0)
}

fn decode_owned(mut bytes: Vec<u8>) -> Result<(String, bool, Eol)> {
    let bom = bytes.starts_with(BOM);
    if bytes.contains(&0) {
        return Err(BINARY.into());
    }
    let mut cursor = if bom { BOM.len() } else { 0 };
    let eol = if !bytes.contains(&b'\r') {
        if bom {
            bytes.drain(..cursor);
        }
        Eol::Lf
    } else {
        // CRLF always shortens the text, so the output cursor can never
        // overtake the next unread byte. Count the original endings in situ.
        let mut count = [0usize; 3];
        let mut first = None;
        let mut dest = 0;
        while cursor < bytes.len() {
            let byte = bytes[cursor];
            cursor += 1;
            let ending = match byte {
                b'\r' if bytes.get(cursor) == Some(&b'\n') => {
                    cursor += 1;
                    Some(Eol::Crlf)
                }
                b'\r' => Some(Eol::Cr),
                b'\n' => Some(Eol::Lf),
                _ => None,
            };
            if let Some(nl) = ending {
                count[nl as usize] += 1;
                first.get_or_insert(nl);
                bytes[dest] = b'\n';
            } else {
                bytes[dest] = byte;
            }
            dest += 1;
        }
        bytes.truncate(dest);
        Eol::dominant(count, first)
    };
    let text = String::from_utf8(bytes).map_err(|_| BAD_ENCODING)?;
    Ok((text, bom, eol))
}

fn normalize(text: &str) -> Cow<'_, str> {
    if text.contains('\r') {
        let normalized = text.replace("\r\n", "\n");
        if normalized.contains('\r') {
            Cow::Owned(normalized.replace('\r', "\n"))
        } else {
            Cow::Owned(normalized)
        }
    } else {
        Cow::Borrowed(text)
    }
}

impl Eol {
    fn bytes(self) -> &'static [u8] {
        match self {
            Self::Lf => b"\n",
            Self::Crlf => b"\r\n",
            Self::Cr => b"\r",
        }
    }

    fn classify(text: &str) -> (Self, bool) {
        if !text.as_bytes().contains(&b'\r') {
            return (Self::Lf, false);
        }
        let mut count = [0usize; 3];
        let mut first = None;
        for newline in endings(text) {
            count[newline as usize] += 1;
            first.get_or_insert(newline);
        }
        (
            Self::dominant(count, first),
            count.iter().filter(|&&n| n != 0).count() > 1,
        )
    }

    fn dominant(count: [usize; 3], first: Option<Self>) -> Self {
        [Self::Lf, Self::Crlf, Self::Cr]
            .into_iter()
            .max_by_key(|n| (count[*n as usize], first.unwrap_or_default() == *n))
            .unwrap_or_default()
    }
}

fn endings(text: &str) -> impl Iterator<Item = Eol> + '_ {
    let mut bytes = text.bytes().peekable();
    std::iter::from_fn(move || {
        while let Some(byte) = bytes.next() {
            match byte {
                b'\n' => return Some(Eol::Lf),
                b'\r' if bytes.next_if_eq(&b'\n').is_some() => return Some(Eol::Crlf),
                b'\r' => return Some(Eol::Cr),
                _ => (),
            }
        }
        None
    })
}

fn encode<'a>(
    text: &'a str,
    old: &[u8],
    bom: Option<bool>,
    eol: Option<Eol>,
) -> Result<Cow<'a, [u8]>> {
    if text.len() > MAX_DOCUMENT {
        return Err("文档超过 32 MiB 上限".into());
    }
    if text.as_bytes().contains(&0) {
        return Err("无法保存含有空字符的文档".into());
    }
    let (previous, was_bom) = decode(old)?;
    let (previous_eol, mixed) = Eol::classify(previous);
    let wanted = eol.unwrap_or(previous_eol);
    let preserve = mixed && previous_eol == wanted;
    // A genuine leading U+FEFF must not be swallowed as the signature on
    // reopening (e.g. after deleting the preceding character).
    let has_bom = bom.unwrap_or(was_bom) || text.starts_with('\u{feff}');
    if !preserve && wanted == Eol::Lf && !has_bom && !text.as_bytes().contains(&b'\r') {
        return Ok(Cow::Borrowed(text.as_bytes()));
    }
    // Preserve mixed line endings by line number when the caller hasn't
    // changed the format. New lines use the old dominant convention.
    let text = normalize(text);
    let mut next = endings(previous);
    let extra = if preserve || wanted == Eol::Crlf {
        text.bytes().filter(|&b| b == b'\n').count()
    } else {
        0
    };
    let mut out = Vec::with_capacity((text.len() + extra + 3).min(MAX_DOCUMENT + 2));
    if has_bom {
        out.extend_from_slice(BOM);
    }
    for part in text.split_inclusive('\n') {
        if out.len() + part.len() > MAX_DOCUMENT {
            return Err("编码后的文档超过 32 MiB 上限".into());
        }
        if let Some(line) = part.strip_suffix('\n') {
            let mut nl = if preserve {
                next.next().unwrap_or(wanted)
            } else {
                wanted
            };
            // If the author deletes the contents between a legacy CR and a
            // lone LF, simply reusing both bytes would merge two logical line
            // breaks into one CRLF. Prefix the second LF with its own CR.
            if preserve && line.is_empty() && nl == Eol::Lf && out.last() == Some(&b'\r') {
                nl = Eol::Crlf;
            }
            out.extend_from_slice(line.as_bytes());
            out.extend_from_slice(nl.bytes());
        } else {
            out.extend_from_slice(part.as_bytes());
        }
        if out.len() > MAX_DOCUMENT {
            return Err("编码后的文档超过 32 MiB 上限".into());
        }
    }
    Ok(Cow::Owned(out))
}

#[cfg(test)]
#[test]
fn deleting_lines_in_mixed_legacy_text_never_merges_paragraphs() {
    for mut n in 0..81 {
        let mut old = String::new();
        for _ in 0..4 {
            old.push_str("原文");
            old.push_str(["\r", "\n", "\r\n"][n % 3]);
            n /= 3;
        }
        for blank in 0..16 {
            let mut edited = String::new();
            for pos in 0..4 {
                if blank & (1 << pos) == 0 {
                    edited.push('🌿');
                }
                edited.push('\n');
            }
            for bom in [false, true] {
                let encoded = encode(&edited, old.as_bytes(), Some(bom), None).unwrap();
                let (decoded, got_bom, _) = decode_owned(encoded.into_owned()).unwrap();
                assert_eq!(decoded, edited, "source {old:?}");
                assert_eq!(got_bom, bom);
            }
        }
    }
}

#[cfg(test)]
#[test]
fn leading_content_feff_is_not_lost_as_a_byte_order_mark() {
    let text = "\u{feff}正文";
    let encoded = encode(text, "A\u{feff}正文".as_bytes(), Some(false), None).unwrap();
    assert_eq!(plain(encoded.into_owned()).unwrap(), text);
}

impl Storage {
    fn forget_verified(&self, path: &Path) {
        if let Ok(mut cache) = self.0.verified.lock() {
            cache.remove(path);
        }
    }

    fn remember_verified(&self, path: &Path, stamp: Stamp, version: &str) {
        let Ok(mut cache) = self.0.verified.lock() else {
            return;
        };
        if cache.len() >= CACHE_ENTRIES {
            cache.retain(|_, entry| entry.checked.elapsed() < CACHE_LIFETIME);
            if cache.len() >= CACHE_ENTRIES {
                if let Some(key) = cache.keys().next().cloned() {
                    cache.remove(&key);
                }
            }
        }
        cache.insert(
            path.to_owned(),
            VerifiedFile {
                stamp,
                version: version.to_owned(),
                checked: Instant::now(),
            },
        );
    }

    pub(super) fn read(&self, path: &Path) -> Result<Document> {
        let path = self.document(path)?;
        let path_str = disk::str_path(&path)?;
        let (file, size) = disk::open(&path, MAX_DOCUMENT, None)?;
        let stamp = Stamp::new(&file.metadata().map_err(disk::error)?);
        let data = disk::read_buffer(&file, size, MAX_DOCUMENT, 256 + path_str.len() * 2)?;
        if data.len() as u64 != stamp.size
            || stamp != Stamp::new(&file.metadata().map_err(disk::error)?)
        {
            return Err("读取时文档已被其他程序修改，请重新打开".into());
        }
        let version = disk::hash(&data);
        let (text, bom, eol) = decode_owned(data)?;
        let document = Document {
            path: path_str.to_owned(),
            text,
            version,
            bom,
            eol,
            modified: stamp.modified.map(disk::millis).unwrap_or_default(),
        };
        self.remember_verified(&path, stamp, &document.version);
        self.remember(&path, false, None);
        Ok(document)
    }

    pub(super) fn check(&self, path: &Path, version: &str, quick: bool) -> Result<&'static str> {
        self.check_grant(path, false)?;
        let stamp = match fs::symlink_metadata(path) {
            Ok(meta) => Stamp::new(&meta),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                self.forget_verified(path);
                return Ok("missing");
            }
            Err(e) => return Err(disk::error(e)),
        };
        let path = self.document(path)?;
        if stamp.size > MAX_DOCUMENT as u64 {
            self.forget_verified(&path);
            return Ok("changed");
        }
        // A metadata shortcut is for polling only. Force a content check at
        // least once per minute even with unchanging timestamps; foreground
        // checks and all saves always verify the actual bytes.
        if quick
            && stamp.modified.is_some()
            && self.0.verified.lock().is_ok_and(|cache| {
                cache.get(&path).is_some_and(|entry| {
                    entry.version == version
                        && entry.stamp == stamp
                        && entry.checked.elapsed() < CACHE_LIFETIME
                })
            })
        {
            return Ok("unchanged");
        }
        if disk::file_hash(&path, MAX_DOCUMENT)? == version {
            self.remember_verified(&path, stamp, version);
            Ok("unchanged")
        } else {
            self.forget_verified(&path);
            Ok("changed")
        }
    }

    pub(super) fn save(
        &self,
        path: &Path,
        text: &str,
        version: Option<&str>,
        bom: Option<bool>,
        eol: Option<Eol>,
        force: bool,
    ) -> Result<Saved> {
        self.check_grant(path, false)?;
        self.coordinate(&[path], || {
            self.commit(path, text, version, bom, eol, force)
        })
    }

    fn commit(
        &self,
        path: &Path,
        text: &str,
        version: Option<&str>,
        bom: Option<bool>,
        eol: Option<Eol>,
        force: bool,
    ) -> Result<Saved> {
        let path = self.document(path)?;
        let exists = path.try_exists().map_err(disk::error)?;
        let old = if exists {
            if !force && version.is_none() {
                return Err(CONFLICT.into());
            }
            let bytes = disk::read(&path, MAX_DOCUMENT)?;
            if !force && version != Some(disk::hash(&bytes).as_str()) {
                return Err(CONFLICT.into());
            }
            bytes
        } else if !force && version.is_some() {
            return Err(CONFLICT.into());
        } else {
            vec![]
        };
        let out = encode(text, &old, bom, eol)?;
        let changed = !exists || old.as_slice() != out.as_ref();
        if changed {
            if exists
                && fs::metadata(&path)
                    .map_err(disk::error)?
                    .permissions()
                    .readonly()
            {
                return Err("此文档为只读文件，请另存为新文档".into());
            }
            let pending = exists
                .then(|| self.begin_snapshot(&path, &old))
                .transpose()?;
            let result =
                disk::replace_document(&path, &out, exists.then_some(old.as_slice()), || {
                    self.document(&path).map(|_| ())
                });
            // A cleanup problem after a successful commit cannot turn it
            // into a false save failure. A full snapshot is already durable.
            if let Some(snapshot) = pending {
                if let Err(error) = self.finish_snapshot(snapshot, result.is_ok()) {
                    eprintln!("清理本地版本失败，{error}");
                }
            }
            result?;
            self.forget_verified(&path);
        }
        self.remember(&path, false, None);
        Ok(Saved {
            path: disk::str_path(&path)?.to_owned(),
            version: if !changed && !force {
                version.unwrap_or_default().to_owned()
            } else {
                disk::hash(&out)
            },
            modified: disk::modified(&path),
        })
    }
}
