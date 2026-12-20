//! Bounded reads and same-directory replacement. No write path opens an
//! existing user document with truncate. A failed commit keeps the old file.

use super::Result;
use sha2::{Digest, Sha256};
use std::{
    ffi::OsStr,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

pub(super) fn error(e: io::Error) -> String {
    #[cfg(windows)]
    if matches!(e.raw_os_error(), Some(32 | 33)) {
        return "文件正被其他程序占用，请稍后重试或另存为新文稿".into();
    }
    match e.kind() {
        io::ErrorKind::StorageFull => "磁盘空间不足，请释放空间后重试或另存到其他磁盘".into(),
        io::ErrorKind::InvalidFilename => "文件名或路径过长，请换用更短的名称".into(),
        io::ErrorKind::NotFound => "找不到文件或文件夹，请检查路径".into(),
        io::ErrorKind::AlreadyExists => "同名文件已存在，请选择另一个名称".into(),
        io::ErrorKind::PermissionDenied => "访问被拒绝，请检查文件权限或只读属性".into(),
        _ => format!("文件操作失败，{e}"),
    }
}

pub(super) fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub(super) fn now() -> u64 {
    millis(SystemTime::now())
}

pub(super) fn modified(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .map(millis)
        .unwrap_or_default()
}

pub(super) fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(super) fn str_path(path: &Path) -> Result<&str> {
    path.to_str().ok_or_else(|| "文件名无法表示为 UTF-8".into())
}

pub(super) fn canonical(path: &Path) -> Result<PathBuf> {
    let full = fs::canonicalize(path).map_err(error)?;
    // Keep normal Windows paths in the UI and JSON. Rust std adds the
    // necessary extended prefix again when doing long-path I/O.
    #[cfg(windows)]
    {
        let s = str_path(&full)?;
        if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
            return Ok(PathBuf::from(format!(r"\\{unc}")));
        }
        if let Some(drive) = s.strip_prefix(r"\\?\") {
            if drive.as_bytes().get(1) == Some(&b':') {
                return Ok(PathBuf::from(drive));
            }
        }
    }
    Ok(full)
}

pub(super) fn name(path: &Path) -> Result<&str> {
    path.file_name()
        .and_then(OsStr::to_str)
        .ok_or_else(|| "文件名无效".into())
}

pub(super) fn parent(path: &Path) -> Result<&Path> {
    path.parent().ok_or_else(|| "找不到上级文件夹".into())
}

// Only call with a trusted parent and an internally generated child name.
// Do not follow user-created redirects into other directories.
pub(super) fn directory(parent: &Path, name: &str) -> Result<PathBuf> {
    let child = parent.join(name);
    match fs::create_dir(&child) {
        Ok(()) => (),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => (),
        Err(e) => return Err(error(e)),
    }
    let actual = canonical(&child)?;
    if !actual.is_dir() || fs::symlink_metadata(&child).map_err(error)?.is_symlink() {
        return Err(super::DENIED.into());
    }
    if actual != child {
        // NTFS can preserve an existing "Assets" spelling. Reuse that exact
        // spelling in Markdown so a later move to Linux keeps links intact.
        if !cfg!(windows)
            || actual.parent() != Some(parent)
            || !actual.as_os_str().eq_ignore_ascii_case(child.as_os_str())
        {
            return Err(super::DENIED.into());
        }
    }
    Ok(actual)
}

fn too_large(limit: usize) -> String {
    format!("文件超过 {} MiB 上限", limit.div_ceil(super::MIB))
}

pub(super) fn open(
    path: &Path,
    limit: usize,
    background: Option<&super::local::Folder>,
) -> Result<(File, usize)> {
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(windows)]
    if background.is_some() {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_FLAG_OPEN_NO_RECALL: u32 = 0x00100000;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x00200000;
        opts.custom_flags(FILE_FLAG_OPEN_NO_RECALL | FILE_FLAG_OPEN_REPARSE_POINT);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        // A path that changed into a FIFO must not strand a worker. Never
        // follow a last-component symlink substituted after validation.
        opts.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
    }
    let f = opts.open(path).map_err(error)?;
    let meta = f.metadata().map_err(error)?;
    if !meta.is_file() || background.is_some_and(|root| !root.includes(&meta)) {
        return Err("只能打开普通文件".into());
    }
    if meta.len() > limit as u64 {
        return Err(too_large(limit));
    }
    Ok((f, meta.len() as usize))
}

pub(super) fn read(path: &Path, limit: usize) -> Result<Vec<u8>> {
    read_impl(path, limit, None)
}

pub(super) fn read_local(
    path: &Path,
    limit: usize,
    folder: &super::local::Folder,
) -> Result<Vec<u8>> {
    read_impl(path, limit, Some(folder))
}

fn read_impl(path: &Path, limit: usize, folder: Option<&super::local::Folder>) -> Result<Vec<u8>> {
    let (f, size) = open(path, limit, folder)?;
    read_open(f, size, limit)
}

pub(super) fn read_open(f: File, size: usize, limit: usize) -> Result<Vec<u8>> {
    read_buffer(&f, size, limit, 0)
}

pub(super) fn read_buffer(f: &File, size: usize, limit: usize, spare: usize) -> Result<Vec<u8>> {
    let mut bytes = Vec::with_capacity(size + 1 + spare);
    f.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    if bytes.len() > limit {
        return Err(too_large(limit));
    }
    Ok(bytes)
}

// Native binary IPC uses one LF-terminated header (JSON or MIME). Each
// caller reserves the small header allowance while reading the file.
pub(super) fn frame(mut payload: Vec<u8>, header: &[u8]) -> Vec<u8> {
    let size = payload.len();
    let offset = header.len() + 1;
    payload.reserve_exact(offset);
    payload.resize(size + offset, 0);
    payload.copy_within(0..size, offset);
    payload[..header.len()].copy_from_slice(header);
    payload[header.len()] = b'\n';
    payload
}

// Checking the focused tab should never allocate another document-sized
// buffer. Detect edits with unchanged mtimes or byte counts as well.
pub(super) fn file_hash(path: &Path, limit: usize) -> Result<String> {
    let (file, _) = open(path, limit, None)?;
    let mut hasher = Sha256::new();
    let mut input = file.take(limit as u64 + 1);
    let mut block = [0u8; 64 * 1024];
    loop {
        let n = input.read(&mut block).map_err(error)?;
        if n == 0 {
            break;
        }
        if input.limit() == 0 {
            return Err(too_large(limit));
        }
        hasher.update(&block[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn still_matches(file: &mut File, previous: &[u8]) -> Result<bool> {
    if file.metadata().map_err(error)?.len() != previous.len() as u64 {
        return Ok(false);
    }
    let mut block = [0u8; 64 * 1024];
    for chunk in previous.chunks(block.len()) {
        let bytes = &mut block[..chunk.len()];
        file.read_exact(bytes).map_err(error)?;
        if bytes != chunk {
            return Ok(false);
        }
    }
    Ok(file.read(&mut block[..1]).map_err(error)? == 0)
}

/// Hold the last verified handle through the rename. A liveness check on
/// the path alone cannot detect another writer holding an advisory lock.
fn verify_original(path: &Path, previous: &[u8]) -> Result<File> {
    let mut opts = OpenOptions::new();
    opts.read(true).write(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Permit our ReplaceFileW and ordinary readers, not new in-place
        // writers. In particular this rejects an existing open write handle.
        const SHARE_READ_DELETE: u32 = 1 | 4;
        opts.share_mode(SHARE_READ_DELETE);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let mut original = opts.open(path).map_err(error)?;
    match original.try_lock_shared() {
        Ok(()) => (),
        Err(fs::TryLockError::WouldBlock) => {
            return Err("文件正被其他程序锁定，请稍后重试或另存为新文稿".into());
        }
        Err(fs::TryLockError::Error(e)) if e.kind() == io::ErrorKind::Unsupported => (),
        Err(fs::TryLockError::Error(e)) => return Err(error(e)),
    }
    if !still_matches(&mut original, previous)? {
        return Err(super::CONFLICT.into());
    }
    Ok(original)
}

pub(super) fn remove(path: &Path) -> Result<()> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(error(e)),
    }
}

static NEXT: AtomicU64 = AtomicU64::new(0);

pub(super) fn unique() -> String {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let seq = NEXT.fetch_add(1, Ordering::Relaxed);
    format!("{stamp:020}-{:08x}-{seq:016x}", std::process::id())
}

/// Only the exact numeric time, process and sequence convention generated
/// above is eligible for automatic recovery or retention cleanup.
pub(super) fn generated_time(id: &str) -> Option<u64> {
    let (stamp, rest) = id.split_once('-')?;
    let (pid, sequence) = rest.split_once('-')?;
    if stamp.len() != 20
        || pid.len() != 8
        || sequence.len() != 16
        || !stamp.bytes().all(|c| c.is_ascii_digit())
        || !pid
            .bytes()
            .chain(sequence.bytes())
            .all(|c| c.is_ascii_hexdigit())
    {
        return None;
    }
    Some(stamp.parse::<u64>().ok()? / 1_000_000)
}

pub(super) fn staging_path(path: &Path) -> Result<PathBuf> {
    // Identify unfinished recovery writes without exposing user document
    // names or exceeding filename limits for an already-long manuscript.
    let prefix = if path.extension() == Some(OsStr::new("json")) {
        format!(".{}.", name(path)?)
    } else {
        ".".into()
    };
    Ok(parent(path)?.join(format!("{prefix}qiye-{}.tmp", unique())))
}

pub(super) fn read_record(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let meta = fs::symlink_metadata(path).map_err(error)?;
    if !meta.is_file() || meta.is_symlink() || canonical(path)? != path {
        return Err(super::DENIED.into());
    }
    // Older Windows tools can add a UTF-8 signature when restoring JSON.
    // Allow just that prefix; a literal U+FEFF in a draft remains untouched.
    const BOM: &[u8] = b"\xef\xbb\xbf";
    let read_limit = limit.saturating_add(BOM.len());
    if meta.len() > read_limit as u64 {
        return Err(too_large(limit));
    }
    let mut bytes = read(path, read_limit)?;
    if bytes.starts_with(BOM) {
        bytes.drain(..BOM.len());
    }
    if bytes.len() > limit {
        return Err(too_large(limit));
    }
    Ok(bytes)
}

struct Temporary(PathBuf);

impl Drop for Temporary {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

pub(super) fn write(path: &Path, bytes: &[u8]) -> Result<()> {
    let exists = path.try_exists().map_err(error)?;
    if exists && canonical(path)? != path {
        return Err(super::DENIED.into());
    }
    replace(path, bytes, exists, || Ok(()))
}

// The caller must supply a path returned by a native save dialog. This
// operation never turns that location into a renderer filesystem grant.
pub(crate) fn write_export(
    target: &Path,
    writer: impl FnOnce(&mut File) -> Result<()>,
    ready: impl FnOnce() -> Result<()>,
) -> Result<String> {
    let destination = canonical(parent(target)?)?.join(name(target)?);
    if !super::access::valid_name(name(&destination)?) {
        return Err("文件名无效".into());
    }
    let status = || match fs::symlink_metadata(&destination) {
        Ok(m) if m.is_file() && !m.is_symlink() && !m.permissions().readonly() => Ok(Some((
            m.len(),
            m.modified().map_err(error)?,
            m.created().ok(),
        ))),
        Ok(_) => Err("导出目标不是可写的普通文件".to_owned()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(error(e)),
    };
    let original = status()?;
    replace_with(&destination, original.is_some(), writer, || {
        if status()? != original {
            return Err("导出期间目标文件发生变化，请重新选择".into());
        }
        ready()
    })?;
    Ok(str_path(&destination)?.to_owned())
}

/// Serialize a large recovery record straight to a staging file. The extra
/// allocation stays bounded even for text with many JSON escape sequences.
pub(super) fn write_json(path: &Path, value: &impl serde::Serialize, limit: usize) -> Result<()> {
    let exists = path.try_exists().map_err(error)?;
    if exists && canonical(path)? != path {
        return Err(super::DENIED.into());
    }
    stage_json(path, value, limit, exists)
}

pub(super) fn write_new_json(
    path: &Path,
    value: &impl serde::Serialize,
    limit: usize,
) -> Result<()> {
    stage_json(path, value, limit, false)
}

fn stage_json(
    path: &Path,
    value: &impl serde::Serialize,
    limit: usize,
    exists: bool,
) -> Result<()> {
    replace_with(
        path,
        exists,
        |file| {
            {
                let mut writer = io::BufWriter::with_capacity(64 * 1024, &mut *file);
                serde_json::to_writer(&mut writer, value)
                    .map_err(|e| format!("未能写入恢复草稿，{e}"))?;
                writer.flush().map_err(error)?;
            }
            if file.metadata().map_err(error)?.len() > limit as u64 {
                return Err(too_large(limit));
            }
            Ok(())
        },
        || Ok(()),
    )
}

/// Flush first, then run the caller's final external-change check immediately
/// before committing. New files use an exclusive move, even after validation.
pub(super) fn replace(
    path: &Path,
    bytes: &[u8],
    existing: bool,
    verify: impl FnOnce() -> Result<()>,
) -> Result<()> {
    replace_with(
        path,
        existing,
        |file| file.write_all(bytes).map_err(error),
        verify,
    )
}

pub(super) fn replace_document(
    path: &Path,
    bytes: &[u8],
    old: Option<&[u8]>,
    verify: impl FnOnce() -> Result<()>,
) -> Result<()> {
    replace_with(
        path,
        old.is_some(),
        |file| file.write_all(bytes).map_err(error),
        || {
            verify()?;
            if old.is_some() != path.try_exists().map_err(error)? {
                return Err(super::CONFLICT.into());
            }
            old.map(|bytes| verify_original(path, bytes)).transpose()
        },
    )
}

fn replace_with<G>(
    path: &Path,
    existing: bool,
    write: impl FnOnce(&mut File) -> Result<()>,
    verify: impl FnOnce() -> Result<G>,
) -> Result<()> {
    let staging = staging_path(path)?;
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(&staging).map_err(error)?;
    let tmp = Temporary(staging);
    let write_result = write(&mut file).and_then(|_| file.sync_all().map_err(error));
    drop(file);
    write_result?;
    let _verified = verify()?;
    if existing {
        replace_existing(&tmp.0, path).map_err(error)?;
    } else {
        move_new(&tmp.0, path).map_err(error)?;
    }
    #[cfg(unix)]
    if let Ok(dir) = File::open(parent(path)?) {
        let _ = dir.sync_all();
    }
    Ok(())
}

#[cfg(not(windows))]
fn replace_existing(temp: &Path, destination: &Path) -> io::Result<()> {
    fs::set_permissions(temp, fs::metadata(destination)?.permissions())?;
    fs::rename(temp, destination)
}

#[cfg(not(windows))]
pub(super) fn move_new(source: &Path, destination: &Path) -> io::Result<()> {
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    {
        use std::{ffi::CString, os::unix::ffi::OsStrExt};
        let from = CString::new(source.as_os_str().as_bytes())?;
        let to = CString::new(destination.as_os_str().as_bytes())?;
        // SAFETY: Both NUL-terminated buffers live through the synchronous
        // system call. Neither OS retains a pointer. In contrast to ordinary
        // rename, these variants never overwrite a concurrent new file.
        #[cfg(target_os = "linux")]
        let code = unsafe {
            libc::syscall(
                libc::SYS_renameat2,
                libc::AT_FDCWD,
                from.as_ptr(),
                libc::AT_FDCWD,
                to.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        };
        #[cfg(target_os = "macos")]
        let code = unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) };
        if code == 0 {
            return Ok(());
        }
        let e = io::Error::last_os_error();
        if !matches!(
            e.raw_os_error(),
            Some(libc::ENOSYS | libc::ENOTSUP | libc::EINVAL)
        ) {
            return Err(e);
        }
    }
    // Older kernels and filesystems without exclusive rename still get
    // no-clobber behavior using an exclusive link on the same filesystem.
    fs::hard_link(source, destination)?;
    fs::remove_file(source)
}

#[cfg(windows)]
pub(super) use win32::move_new;
#[cfg(windows)]
use win32::replace_existing;

#[cfg(windows)]
mod win32 {
    use super::*;
    use std::{ffi::c_void, os::windows::ffi::OsStrExt, ptr::null_mut};

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn ReplaceFileW(
            file: *const u16,
            replacement: *const u16,
            backup: *const u16,
            flags: u32,
            exclude: *mut c_void,
            reserved: *mut c_void,
        ) -> i32;
        fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
    }

    fn wide(path: &Path) -> Vec<u16> {
        // Callers supply validated absolute paths with no traversal components.
        let s = path.as_os_str().to_string_lossy();
        let extended = if let Some(unc) = s.strip_prefix(r"\\") {
            format!(r"\\?\UNC\{unc}")
        } else {
            format!(r"\\?\{s}")
        };
        OsStr::new(&extended).encode_wide().chain([0]).collect()
    }

    pub(in super::super) fn move_new(source: &Path, destination: &Path) -> io::Result<()> {
        const MOVEFILE_WRITE_THROUGH: u32 = 8;
        // SAFETY: Both buffers are valid NUL-terminated strings for this call.
        if unsafe {
            MoveFileExW(
                wide(source).as_ptr(),
                wide(destination).as_ptr(),
                MOVEFILE_WRITE_THROUGH,
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    pub(super) fn replace_existing(temp: &Path, destination: &Path) -> io::Result<()> {
        // ReplaceFileW preserves the original ACL, creation time and streams.
        // With no backup path, error 1176 could destroy the original name.
        let backup = temp.with_extension("bak");
        if backup.try_exists()? {
            return Err(io::ErrorKind::AlreadyExists.into());
        }
        // SAFETY: All names are valid UTF-16 NUL-terminated buffers, the two
        // reserved arguments must be null, and no pointer is retained.
        let success = unsafe {
            ReplaceFileW(
                wide(destination).as_ptr(),
                wide(temp).as_ptr(),
                wide(&backup).as_ptr(),
                0,
                null_mut(),
                null_mut(),
            )
        };
        if success == 0 {
            let e = io::Error::last_os_error();
            if e.raw_os_error() == Some(1177) && backup.is_file() {
                // Never overwrite a concurrent writer. Keep the backup on disk
                // and report its location if rollback itself fails.
                if move_new(&backup, destination).is_err() {
                    return Err(io::Error::other(format!(
                        "{e}，原文备份位于 {}",
                        backup.display()
                    )));
                }
            }
            return Err(e);
        }
        let _ = fs::remove_file(backup);
        Ok(())
    }
}
