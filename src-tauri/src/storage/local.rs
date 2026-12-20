//! Background search must not hydrate placeholders or cross into a mounted
//! network filesystem. An explicit user request to open a document is separate.

use super::{disk, Result};
#[cfg(unix)]
use std::os::unix::fs::MetadataExt;
use std::{fs, path::Path};

const NON_LOCAL: &str = "此操作只支持本地可用的文件，请先下载到本机";

pub(super) struct Folder {
    #[cfg(unix)]
    device: u64,
}

impl Folder {
    pub(super) fn new(path: &Path, authorized_root: &Path) -> Result<Self> {
        #[cfg(windows)]
        if !local_volume(path) {
            return Err(NON_LOCAL.into());
        }
        // In particular, a mapped directory or cloud placeholder may lie
        // between a previously authorized root and the requested subfolder.
        let mut cursor = std::path::PathBuf::new();
        for part in path.components() {
            cursor.push(part);
            if !cursor.is_absolute() {
                continue;
            }
            let meta = fs::symlink_metadata(&cursor).map_err(disk::error)?;
            if !meta.is_dir() || !resident(&meta) {
                return Err(NON_LOCAL.into());
            }
            if cursor.starts_with(authorized_root)
                && cursor != authorized_root
                && !super::access::visible(disk::name(&cursor)?, &meta)
            {
                return Err("不能在隐藏文件夹中搜索".into());
            }
        }
        #[cfg(not(windows))]
        if !local_volume(path) {
            return Err(NON_LOCAL.into());
        }
        Ok(Self {
            #[cfg(unix)]
            device: fs::symlink_metadata(path).map_err(disk::error)?.dev(),
        })
    }

    pub(super) fn includes(&self, meta: &fs::Metadata) -> bool {
        #[cfg(unix)]
        if self.device != meta.dev() {
            return false;
        }
        resident(meta)
    }
}

#[cfg(windows)]
fn resident_attributes(flags: u32) -> bool {
    const REPARSE_POINT: u32 = 0x400;
    const OFFLINE: u32 = 0x1000;
    const RECALL_ON_OPEN: u32 = 0x00040000;
    const RECALL_ON_DATA_ACCESS: u32 = 0x00400000;
    flags & (REPARSE_POINT | OFFLINE | RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS) == 0
}

fn resident(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if !resident_attributes(meta.file_attributes()) {
            return false;
        }
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::macos::fs::MetadataExt as MacMetadataExt;
        const SF_DATALESS: u32 = 0x40000000;
        if meta.st_flags() & SF_DATALESS != 0 {
            return false;
        }
    }
    !meta.is_symlink()
}

#[cfg(windows)]
fn local_volume(path: &Path) -> bool {
    use std::path::{Component, Prefix};
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetDriveTypeW(root: *const u16) -> u32;
    }
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return false;
    };
    let Prefix::Disk(letter) = prefix.kind() else {
        return false;
    };
    let root = [letter as u16, b':' as u16, b'\\' as u16, 0];
    // SAFETY: root is a NUL-terminated drive root, valid through the call.
    // Removable, fixed, CD-ROM and RAM disk. Never probe a UNC path.
    matches!(unsafe { GetDriveTypeW(root.as_ptr()) }, 2 | 3 | 5 | 6)
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn local_volume(path: &Path) -> bool {
    use std::{ffi::CString, mem::MaybeUninit, os::unix::ffi::OsStrExt};
    let Ok(path) = CString::new(path.as_os_str().as_bytes()) else {
        return false;
    };
    let mut stats = MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: statfs writes a complete structure on success only. The path
    // is a NUL-terminated string that outlives this synchronous call.
    if unsafe { libc::statfs(path.as_ptr(), stats.as_mut_ptr()) } != 0 {
        return false;
    }
    let volume = unsafe { stats.assume_init() };
    #[cfg(target_os = "macos")]
    {
        volume.f_flags & libc::MNT_LOCAL as u32 != 0
    }
    #[cfg(target_os = "linux")]
    {
        // Linux has no MNT_LOCAL flag. Exclude FUSE (rclone, sshfs), NFS,
        // CIFS and unknown file systems by admitting only local formats.
        matches!(
            volume.f_type as u32,
            0xef53 | 0x9123683e | 0x58465342 | 0x2fc12fc1 | 0xf2f52010 | // ext, Btrfs, XFS, ZFS, F2FS
            0x4d44 | 0x2011bab0 | 0x5346544e | // FAT, exFAT, NTFS
            0x01021994 | 0x858458f6 | 0x794c7630 // tmpfs, ramfs, overlayfs
        )
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
fn local_volume(_: &Path) -> bool {
    false
}

#[cfg(windows)]
#[test]
fn excludes_unc_and_cloud_placeholders_without_opening_them() {
    assert!(!local_volume(Path::new(r"\\server\share\notes")));
    for flag in [0x400, 0x1000, 0x40000, 0x400000] {
        assert!(!resident_attributes(flag | 0x20));
    }
    assert!(resident_attributes(0x20));
}
