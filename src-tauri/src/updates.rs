//! The webview can request a check or apply an already verified package.
//! It cannot provide a URL, signature, path or installer arguments.
use reqwest::{redirect, Client, StatusCode};
use semver::Version;
use serde::Serialize;
use std::{
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{
    utils::{config::BundleType, platform::bundle_type},
    AppHandle, Manager, State,
};
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

const RELEASES: &str = "https://github.com/CodeMarker0/folby/releases/";
const MANIFEST_LIMIT: usize = 64 * 1024;
const PACKAGE_LIMIT: usize = 160 * 1024 * 1024;

#[derive(Default)]
pub struct Updates {
    pending: tokio::sync::Mutex<Option<Pending>>,
}

struct Pending {
    update: Update,
    package: File,
    offset: u64,
}

#[derive(Debug, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Status {
    Current,
    Available { version: String },
    Manual { version: String },
    Ready { version: String },
}

fn allowed_destination(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && match url.host_str() {
            Some("github.com") => url.as_str().starts_with(RELEASES),
            Some("release-assets.githubusercontent.com" | "objects.githubusercontent.com") => true,
            _ => false,
        }
}

fn valid_asset(url: &Url, version: &Version, suffix: &str) -> bool {
    let tail = format!("/Folby_{version}_{suffix}");
    ["v", ""]
        .iter()
        .any(|prefix| url.as_str() == format!("{RELEASES}download/{prefix}{version}{tail}"))
}

fn target() -> Option<(&'static str, &'static str)> {
    let exe = std::env::current_exe().ok()?;
    if exe.with_extension("portable").exists() || cfg!(debug_assertions) {
        return None;
    }
    match (std::env::consts::OS, std::env::consts::ARCH, bundle_type()) {
        ("windows", arch, Some(BundleType::Nsis)) => windows_target(arch),
        ("linux", "x86_64", Some(BundleType::Deb)) => Some(("linux-x86_64", "amd64.deb")),
        ("macos", arch, Some(BundleType::App)) => {
            let app = exe.ancestors().nth(3)?;
            if app.extension()? != "app" || app.starts_with("/Volumes") {
                return None;
            }
            match arch {
                "x86_64" => Some(("darwin-x86_64", "universal.app.tar.gz")),
                "aarch64" => Some(("darwin-aarch64", "universal.app.tar.gz")),
                _ => None,
            }
        }
        _ => None,
    }
}

fn windows_target(arch: &str) -> Option<(&'static str, &'static str)> {
    match arch {
        "x86_64" => Some(("windows-x86_64", "x64-setup.exe")),
        "aarch64" => Some(("windows-aarch64", "arm64-setup.exe")),
        _ => None,
    }
}

fn announced(raw: &serde_json::Value, current: &Version) -> Result<Option<Version>, &'static str> {
    let version =
        Version::parse(raw["version"].as_str().ok_or("manifest")?).map_err(|_| "manifest")?;
    Ok(
        (version.pre.is_empty() && version.build.is_empty() && version > *current)
            .then_some(version),
    )
}

fn direct_distribution(identifier: &str) -> bool {
    identifier == "studio.folby.writer"
}

fn production(app: &AppHandle) -> bool {
    direct_distribution(&app.config().identifier) && !cfg!(debug_assertions)
}

fn release<R: tauri::Runtime>(
    app: &AppHandle<R>,
    raw: serde_json::Value,
    next: &Version,
    (platform, suffix): (&str, &str),
) -> Result<Update, &'static str> {
    let update = app
        .updater_builder()
        .target(platform)
        .restart_after_install(true)
        .build()
        .map_err(|_| "config")?
        .restore_update(raw)
        .map_err(|_| "manifest")?
        .ok_or("manifest")?;
    if !valid_asset(&update.download_url, next, suffix) {
        return Err("origin");
    }
    Ok(update)
}

// One private file holds the manifest and payload together. A restart must
// revalidate the platform, signed version and contents before offering it.
const HEADER: &[u8] = b"Folby update\0\x01";

fn ordinary(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    !meta.is_symlink()
}

fn cache_slot(base: &Path, create: bool) -> Option<(PathBuf, Option<File>)> {
    let dir = base.join("updates");
    for path in [base, &dir] {
        if create && !path.exists() {
            fs::create_dir(path).ok()?;
        }
        let meta = fs::symlink_metadata(path).ok()?;
        if !meta.is_dir() || !ordinary(&meta) {
            return None;
        }
    }
    let path = dir.join("pending.bin");
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.is_file() && ordinary(&meta) => {
            let mut options = File::options();
            options.read(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::OpenOptionsExt;
                options.custom_flags(0x00200000); // FILE_FLAG_OPEN_REPARSE_POINT
            }
            let mut file = options.open(&path).ok()?;
            let mut marker = [0; HEADER.len()];
            file.read_exact(&mut marker).ok()?;
            (marker == HEADER).then_some((path, Some(file)))
        }
        Err(e) if create && e.kind() == std::io::ErrorKind::NotFound => Some((path, None)),
        _ => None,
    }
}

fn stage(base: &Path, manifest: &[u8], bytes: &[u8]) -> Option<(File, u64)> {
    let (path, _) = cache_slot(base, true)?;
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent()?).ok()?;
    tmp.write_all(HEADER).ok()?;
    tmp.write_all(&(manifest.len() as u32).to_le_bytes()).ok()?;
    tmp.write_all(manifest).ok()?;
    let offset = tmp.stream_position().ok()?;
    tmp.write_all(bytes).ok()?;
    Some((tmp.persist(path).ok()?, offset))
}

fn payload(file: &mut File, offset: u64) -> Option<Vec<u8>> {
    let size = file.metadata().ok()?.len().checked_sub(offset)?;
    if size == 0 || size > PACKAGE_LIMIT as u64 {
        return None;
    }
    let mut bytes = vec![0; size as usize];
    file.seek(SeekFrom::Start(offset)).ok()?;
    file.read_exact(&mut bytes).ok()?;
    Some(bytes)
}

fn read_manifest(file: &mut File) -> Option<serde_json::Value> {
    file.seek(SeekFrom::Start(HEADER.len() as u64)).ok()?;
    let mut len = [0; 4];
    file.read_exact(&mut len).ok()?;
    let size = u32::from_le_bytes(len) as usize;
    if size > MANIFEST_LIMIT {
        return None;
    }
    let mut manifest = vec![0; size];
    file.read_exact(&mut manifest).ok()?;
    serde_json::from_slice(&manifest).ok()
}

fn clear_cache(base: &Path) {
    if let Some((path, _)) = cache_slot(base, false) {
        let _ = fs::remove_file(path);
    }
}

fn restore<R: tauri::Runtime>(
    app: &AppHandle<R>,
    base: &Path,
    platform: (&str, &str),
) -> Option<Pending> {
    let mut package = cache_slot(base, false)?.1?;
    let cached = (|| {
        let raw = read_manifest(&mut package)?;
        let next = announced(&raw, &app.package_info().version).ok()??;
        let update = release(app, raw, &next, platform).ok()?;
        let offset = package.stream_position().ok()?;
        update.verify(&payload(&mut package, offset)?).ok()?;
        Some(Pending {
            update,
            package,
            offset,
        })
    })();
    if cached.is_none() {
        clear_cache(base);
    }
    cached
}

#[tauri::command]
pub async fn restore_pending_update(
    app: AppHandle,
    updates: State<'_, Updates>,
) -> Result<Option<Status>, &'static str> {
    if !production(&app) {
        return Ok(None);
    }
    let Some(platform) = target() else {
        return Ok(None);
    };
    let mut pending = updates.pending.try_lock().map_err(|_| "busy")?;
    if pending.is_none() {
        let base = app.path().app_local_data_dir().map_err(|_| "storage")?;
        *pending = tauri::async_runtime::spawn_blocking(move || restore(&app, &base, platform))
            .await
            .map_err(|_| "storage")?;
    }
    Ok(pending.as_ref().map(|p| Status::Ready {
        version: p.update.version.clone(),
    }))
}

async fn fetch(
    client: &Client,
    url: Url,
    max: usize,
    seconds: u64,
) -> Result<Option<Vec<u8>>, &'static str> {
    if !allowed_destination(&url) {
        return Err("origin");
    }
    let mut res = client
        .get(url)
        .timeout(Duration::from_secs(seconds))
        .send()
        .await
        .map_err(|_| "network")?;
    if res.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if res.status() != StatusCode::OK || res.content_length().is_some_and(|n| n > max as u64) {
        return Err("response");
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| "network")? {
        if chunk.len() > max - bytes.len() {
            return Err("size");
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(Some(bytes))
}

#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    updates: State<'_, Updates>,
    download: bool,
) -> Result<Status, &'static str> {
    // Test copies and development builds must never install a production release.
    if !production(&app) {
        return Ok(Status::Current);
    }
    let mut pending = updates.pending.try_lock().map_err(|_| "busy")?;
    let client = Client::builder()
        .https_only(true)
        .user_agent("Folby-Updater")
        .redirect(redirect::Policy::custom(|attempt| {
            if attempt.previous().len() <= 5 && allowed_destination(attempt.url()) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| "network")?;
    let endpoint = format!("{RELEASES}latest/download/latest.json")
        .parse()
        .map_err(|_| "manifest")?;
    let manifest = fetch(&client, endpoint, MANIFEST_LIMIT, 20)
        .await?
        .ok_or("manifest")?;
    let raw = serde_json::from_slice(&manifest).map_err(|_| "manifest")?;
    let Some(next) = announced(&raw, &app.package_info().version)? else {
        if pending.take().is_some() {
            if let Ok(base) = app.path().app_local_data_dir() {
                clear_cache(&base);
            }
        }
        return Ok(Status::Current);
    };
    let version = next.to_string();
    let Some(platform) = target() else {
        return Ok(Status::Manual { version });
    };
    let update = release(&app, raw, &next, platform)?;
    if pending
        .as_ref()
        .is_some_and(|p| p.update.version == version && p.update.signature == update.signature)
    {
        return Ok(Status::Ready { version });
    }
    if !download {
        return Ok(Status::Available { version });
    }
    let bytes = fetch(&client, update.download_url.clone(), PACKAGE_LIMIT, 240)
        .await?
        .ok_or("package")?;
    let staged = tauri::async_runtime::spawn_blocking(move || {
        update.verify(&bytes).map_err(|_| "signature")?;
        let cached = app
            .path()
            .app_local_data_dir()
            .ok()
            .and_then(|base| stage(&base, &manifest, &bytes));
        let (package, offset) = if let Some(cached) = cached {
            cached
        } else {
            let mut file = tempfile::tempfile().map_err(|_| "storage")?;
            file.write_all(&bytes).map_err(|_| "storage")?;
            (file, 0)
        };
        Ok::<_, &'static str>(Pending {
            update,
            package,
            offset,
        })
    })
    .await
    .map_err(|_| "download")??;
    *pending = Some(staged);
    Ok(Status::Ready { version })
}

#[tauri::command]
pub async fn install_pending_update(
    app: AppHandle,
    updates: State<'_, Updates>,
    version: String,
) -> Result<(), &'static str> {
    if !production(&app) {
        return Err("unavailable");
    }
    let mut pending = updates.pending.try_lock().map_err(|_| "busy")?;
    let Pending {
        update,
        mut package,
        offset,
    } = pending
        .take_if(|p| p.update.version == version)
        .ok_or("missing")?;
    tauri::async_runtime::spawn_blocking(move || -> Result<(), &'static str> {
        let bytes = payload(&mut package, offset).ok_or("storage")?;
        drop(package);
        // On Windows the installer can exit the process directly.
        crate::storage::window::save(&app);
        // Tauri rechecks the signature and signed version before installation.
        update.install(bytes).map_err(|_| "install")?;
        // On Windows the updater exits this process and NSIS handles relaunch.
        if cfg!(windows) {
            Ok(())
        } else {
            app.restart()
        }
    })
    .await
    .map_err(|_| "install")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_direct_builds_can_update_outside_the_store() {
        let direct: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let store: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.store.conf.json")).unwrap();
        assert!(direct_distribution(direct["identifier"].as_str().unwrap()));
        assert!(!direct_distribution(store["identifier"].as_str().unwrap()));
        assert!(!direct_distribution("studio.folby.writer.qa"));
    }

    // Inert test data signed with a disposable key using Tauri's CLI.
    // Exercise the same public verifier used on download and install.
    #[test]
    fn package_signature_is_bound_to_the_announced_version() {
        const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEY1MEFGMUUwNTYxNUJFMEQKUldRTnZoVlc0UEVLOWV6L2RkRUZWSnFNdUVJbFRYRklvZmJSUkZNQ1FtY2wzNjBkQ2ZVVUNxMkwK";
        const SIG: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVRTnZoVlc0UEVLOVFSenZNeDFlLzVpMzE5Q1ZFVGdrcmdoV0FvNUtKaTEvNVdHckJzaUpxS1FIeFZWNVA3bTlhWlEyWmw0ZXhwMUViYWZSeGZmMkNsUTNKYUtqTXdFa0E0PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk3NzUwMDM0CWZpbGU6ZXhhbXBsZS50eHQJdmVyc2lvbjoyLjAuMApmdkdwRjExZTFuQlRscDVZWUR1V2RvcjdUdzdNN25rVldoV0VaWGFCWFFBZDVPQzRUMitMUjJkUzl1cWowamhuZy9vUEdRZnNRSks4MmJGOXVWYVZCUT09Cg==";
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let mut plugin = config["plugins"]["updater"].clone();
        assert_eq!(plugin["requireSignedVersion"], true);
        plugin["pubkey"] = KEY.into();
        context
            .config_mut()
            .plugins
            .0
            .insert("updater".into(), plugin);
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let updater = app
            .updater_builder()
            .target("windows-x86_64")
            .build()
            .unwrap();
        let load = |version| {
            updater.restore_update(serde_json::json!({
            "version": version, "platforms": { "windows-x86_64": {
                "url": "https://github.com/CodeMarker0/folby/releases/download/v2.0.0/Folby_2.0.0_x64-setup.exe",
                "signature": SIG
            }}
        })).unwrap().unwrap()
        };
        let release = load("2.0.0");
        release.verify(b"Folby update fixture").unwrap();
        assert!(release.verify(b"Partial update").is_err());
        assert!(load("2.1.0").verify(b"Folby update fixture").is_err());

        let folder = tempfile::tempdir().unwrap();
        let base = folder.path();
        let platform = ("windows-x86_64", "x64-setup.exe");
        let manifest = serde_json::to_vec(&release.raw_json).unwrap();
        let bytes = b"Folby update fixture";
        drop(stage(base, &manifest, bytes).unwrap());
        let mut cached = restore(app.handle(), base, platform).unwrap();
        assert_eq!(cached.update.version, "2.0.0");
        assert_eq!(payload(&mut cached.package, cached.offset).unwrap(), bytes);
        drop(cached);

        for (raw, data) in [
            (manifest.clone(), &b"partial"[..]),
            (serde_json::to_vec(&load("2.1.0").raw_json).unwrap(), bytes),
            (br#"{"version":"0.0.0"}"#.to_vec(), bytes),
            (vec![0; MANIFEST_LIMIT + 1], bytes),
        ] {
            drop(stage(base, &raw, data).unwrap());
            assert!(restore(app.handle(), base, platform).is_none());
            assert!(cache_slot(base, false).is_none());
        }
    }

    #[test]
    fn the_cache_never_replaces_unrelated_files() {
        let folder = tempfile::tempdir().unwrap();
        let base = folder.path();
        assert!(cache_slot(base, false).is_none());
        assert!(!base.join("updates").exists());
        let (path, _) = cache_slot(base, true).unwrap();
        fs::write(&path, b"this is not a Folby update").unwrap();
        assert!(stage(base, b"{}", b"data").is_none());
        clear_cache(base);
        assert_eq!(fs::read(path).unwrap(), b"this is not a Folby update");
    }

    #[cfg(unix)]
    #[test]
    fn the_cache_ignores_linked_files_and_directories() {
        use std::os::unix::fs::symlink;
        let folder = tempfile::tempdir().unwrap();
        let base = folder.path();
        let other = tempfile::tempdir().unwrap();
        drop(stage(other.path(), b"{}", b"fixture").unwrap());
        let (path, _) = cache_slot(other.path(), false).unwrap();
        symlink(other.path().join("updates"), base.join("updates")).unwrap();
        assert!(stage(base, b"{}", b"replace").is_none());
        clear_cache(base);
        fs::remove_file(base.join("updates")).unwrap();
        fs::create_dir(base.join("updates")).unwrap();
        symlink(&path, base.join("updates/pending.bin")).unwrap();
        assert!(cache_slot(base, false).is_none());
        clear_cache(base);
        assert!(path.exists());
    }

    #[test]
    fn only_stable_newer_versions_are_eligible() {
        let current = Version::new(1, 2, 3);
        for v in [
            "0.9.0",
            "1.2.3",
            "1.2.3+build",
            "1.2.5-beta.2",
            "2.0.0-alpha.1",
        ] {
            assert!(announced(&serde_json::json!({"version": v}), &current)
                .unwrap()
                .is_none());
        }
        assert_eq!(
            announced(&serde_json::json!({"version":"1.10.0"}), &current).unwrap(),
            Some(Version::new(1, 10, 0))
        );
        for v in [
            serde_json::Value::Null,
            serde_json::json!({"version":"2.0"}),
            serde_json::json!({"version": 34}),
        ] {
            assert!(announced(&v, &current).is_err());
        }
    }

    #[test]
    fn only_this_repos_release_and_asset_cdn_can_receive_requests() {
        for bad in [
            "http://github.com/CodeMarker0/folby/releases/latest",
            "https://github.com/another/folby/releases/latest",
            "https://github.com/CodeMarker0/folby/releases-other/file",
            "https://github.com:8080/CodeMarker0/folby/releases/latest",
            "https://user@release-assets.githubusercontent.com/file",
            "https://127.0.0.1/file",
            "https://release-assets.githubusercontent.com.example.com/a",
        ] {
            assert!(!allowed_destination(&Url::parse(bad).unwrap()), "{bad}");
        }
        assert!(allowed_destination(
            &Url::parse("https://release-assets.githubusercontent.com/a?token=example").unwrap()
        ));
    }

    #[test]
    fn windows_updates_match_the_installed_architecture() {
        let version = Version::new(1, 2, 3);
        for (arch, key, suffix, other) in [
            (
                "x86_64",
                "windows-x86_64",
                "x64-setup.exe",
                "arm64-setup.exe",
            ),
            (
                "aarch64",
                "windows-aarch64",
                "arm64-setup.exe",
                "x64-setup.exe",
            ),
        ] {
            let (platform, file) = windows_target(arch).unwrap();
            assert_eq!((platform, file), (key, suffix));
            let url = |name: &str| {
                Url::parse(&format!("{RELEASES}download/v1.2.3/Folby_1.2.3_{name}")).unwrap()
            };
            assert!(valid_asset(&url(suffix), &version, file));
            assert!(!valid_asset(&url(other), &version, file));
        }
        assert!(windows_target("x86").is_none());
    }

    #[test]
    fn package_must_match_tag_platform_and_version() {
        let version = Version::new(1, 2, 3);
        let matches = |asset: &str| {
            valid_asset(
                &Url::parse(&format!("{RELEASES}download/{asset}")).unwrap(),
                &version,
                "x64-setup.exe",
            )
        };
        assert!(matches("v1.2.3/Folby_1.2.3_x64-setup.exe"));
        assert!(matches("1.2.3/Folby_1.2.3_x64-setup.exe"));
        for bad in [
            "v1.2.2/Folby_1.2.3_x64-setup.exe",
            "v1.2.3/Folby_1.2.3_amd64.deb",
            "v1.2.3/Folby_1.2.3_x64-setup.exe?other=1",
            "v1.2.3/Folby_1.2.2_x64-setup.exe",
        ] {
            assert!(!matches(bad));
        }
    }
}
