//! The webview can request a check or apply an already verified package.
//! It cannot provide a URL, signature, path or installer arguments.
use reqwest::{redirect, Client, StatusCode};
use semver::Version;
use serde::Serialize;
use std::{
    io::{Read, Seek, Write},
    sync::Mutex,
    time::Duration,
};
use tauri::{
    utils::{config::BundleType, platform::bundle_type},
    AppHandle, State,
};
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

const RELEASES: &str = "https://github.com/CodeMarker0/folby/releases/";
const MANIFEST_LIMIT: usize = 64 * 1024;
const PACKAGE_LIMIT: usize = 160 * 1024 * 1024;

#[derive(Default)]
pub struct Updates {
    checking: tokio::sync::Mutex<()>,
    pending: Mutex<Option<Pending>>,
}

struct Pending {
    update: Update,
    package: std::fs::File,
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
        ("windows", "x86_64", Some(BundleType::Nsis)) => Some(("windows-x86_64", "x64-setup.exe")),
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

fn announced(raw: &serde_json::Value, current: &Version) -> Result<Option<Version>, &'static str> {
    let version =
        Version::parse(raw["version"].as_str().ok_or("manifest")?).map_err(|_| "manifest")?;
    Ok(
        (version.pre.is_empty() && version.build.is_empty() && version > *current)
            .then_some(version),
    )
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
    if app.config().identifier != "studio.qiye.writer" || cfg!(debug_assertions) {
        return Ok(Status::Current);
    }
    let _guard = updates.checking.try_lock().map_err(|_| "busy")?;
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
    let Some(bytes) = fetch(&client, endpoint, MANIFEST_LIMIT, 20).await? else {
        return Ok(Status::Current);
    };
    let raw = serde_json::from_slice(&bytes).map_err(|_| "manifest")?;
    let Some(next) = announced(&raw, &app.package_info().version)? else {
        return Ok(Status::Current);
    };
    let version = next.to_string();
    let Some((platform, suffix)) = target() else {
        return Ok(Status::Manual { version });
    };
    let updater = app
        .updater_builder()
        .target(platform)
        .restart_after_install(false)
        .build()
        .map_err(|_| "config")?;
    let update = updater
        .restore_update(raw)
        .map_err(|_| "manifest")?
        .ok_or("manifest")?;
    if !valid_asset(&update.download_url, &next, suffix) {
        return Err("origin");
    }
    if !download {
        return Ok(Status::Available { version });
    }
    if updates
        .pending
        .lock()
        .map_err(|_| "busy")?
        .as_ref()
        .is_some_and(|p| p.update.version == version && p.update.signature == update.signature)
    {
        return Ok(Status::Ready { version });
    }
    let bytes = fetch(&client, update.download_url.clone(), PACKAGE_LIMIT, 240)
        .await?
        .ok_or("package")?;
    let pending = tauri::async_runtime::spawn_blocking(move || {
        update.verify(&bytes).map_err(|_| "signature")?;
        // Keep the download out of the JS heap. The unnamed file is removed
        // by the OS on close, including crashes and cancelled installations.
        let mut package = tempfile::tempfile().map_err(|_| "storage")?;
        package.write_all(&bytes).map_err(|_| "storage")?;
        Ok::<_, &'static str>(Pending { update, package })
    })
    .await
    .map_err(|_| "download")??;
    *updates.pending.lock().map_err(|_| "busy")? = Some(pending);
    Ok(Status::Ready { version })
}

#[tauri::command]
pub async fn install_pending_update(updates: State<'_, Updates>) -> Result<(), &'static str> {
    let Some(Pending {
        update,
        mut package,
    }) = updates.pending.lock().map_err(|_| "busy")?.take()
    else {
        return Err("missing");
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut bytes = Vec::new();
        package.rewind().map_err(|_| "storage")?;
        package.read_to_end(&mut bytes).map_err(|_| "storage")?;
        drop(package);
        // Tauri rechecks the signature and signed version before installation.
        update.install(bytes).map_err(|_| "install")
    })
    .await
    .map_err(|_| "install")?
}

#[cfg(test)]
mod tests {
    use super::*;

    // Inert test data signed with a disposable key using Tauri's CLI.
    // Exercise the same public verifier used on download and on quit.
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
