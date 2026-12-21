use super::*;
use std::{fs, io::Read, path::PathBuf};
use tempfile::TempDir;
use zip::ZipArchive;

fn fixture() -> (TempDir, Storage, Request, PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let store = Storage::new(temp.path().join("data")).unwrap();
    let source = temp.path().join("原件.md");
    fs::write(&source, "saved version").unwrap();
    let doc = store.grant(source).unwrap();
    fs::write(
        temp.path().join("草图 1.png"),
        include_bytes!("../../../icons/32x32.png"),
    )
    .unwrap();
    fs::write(
        temp.path().join("湖.webp"),
        include_bytes!("../../../../examples/插图/湖上.webp"),
    )
    .unwrap();
    let req = Request {
        path: Some(doc),
        name: "文章.zip".into(),
        text: "# 书稿 🌿\n\n![封面](assets/cover.webp)\n\n![图标](assets/image-002.png)\n\n".into(),
        assets: vec![
            Asset {
                src: "湖.webp".into(),
                name: "cover.webp".into(),
            },
            Asset {
                src: "./草图%201.png".into(),
                name: "image-002.png".into(),
            },
        ],
        locale: Some("zh-CN".into()),
        job_id: Some("roundtrip".into()),
    };
    let path = temp.path().join(&req.name);
    (temp, store, req, path)
}

#[test]
fn unzip_and_compare_all_text_and_asset_bytes_including_unicode() {
    let (temp, store, req, target) = fixture();
    let task = Exports::default().start(req.job_id.clone()).unwrap();
    req.validate().unwrap();
    let output = write_bundle(&store, &req, &target, &task).unwrap().unwrap();
    assert!(store.authorized(Path::new(&output)).is_err());
    let mut archive = ZipArchive::new(File::open(&target).unwrap()).unwrap();
    assert_eq!(archive.len(), 3);
    for (name, source) in [
        ("article.md", req.text.as_bytes().to_vec()),
        (
            "assets/cover.webp",
            fs::read(temp.path().join("湖.webp")).unwrap(),
        ),
        (
            "assets/image-002.png",
            fs::read(temp.path().join("草图 1.png")).unwrap(),
        ),
    ] {
        let mut bytes = vec![];
        let mut entry = archive.by_name(name).unwrap();
        assert_eq!(entry.compression(), CompressionMethod::Stored);
        entry.read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes, source);
    }
    assert_eq!(
        fs::read_to_string(temp.path().join("原件.md")).unwrap(),
        "saved version"
    );
}

#[test]
fn unsafe_duplicate_or_ambiguous_names_never_enter_an_archive() {
    let (_temp, _store, mut req, _target) = fixture();
    for candidate in [
        "../hidden.png",
        r"..\escape.png",
        "/abs.png",
        "a.png.exe",
        "sub/a.png",
        ".jpg",
        "bad:entry.bmp",
        "a.jpg\n",
        "~user.jpg",
        "NUL.png",
        "LPT1.webp",
        "COVER.webp",
    ] {
        req.assets[1].name = candidate.into();
        assert!(req.validate().is_err(), "{candidate}");
    }
    req.assets[1].name = "image-001.png".into();
    req.path = None;
    assert!(req.validate().is_err());
    req.assets.clear();
    assert!(req.validate().is_ok());
    req.assets = (0..513)
        .map(|n| Asset {
            src: "a.png".into(),
            name: format!("{n}.png"),
        })
        .collect();
    assert!(req.validate().is_err());
}

#[test]
fn missing_changed_or_denied_assets_leave_no_partial_or_replaced_file() {
    let (temp, store, mut req, target) = fixture();
    let task = Exports::default().start(req.job_id.clone()).unwrap();
    req.validate().unwrap();
    for bad in [
        "missing.png",
        "../photo.png",
        "https://images.example.com/image.png",
        "湖.webp",
    ] {
        req.assets[1].src = bad.into();
        assert!(write_bundle(&store, &req, &target, &task).is_err());
        assert!(!target.exists());
    }
    fs::write(&target, b"existing archive").unwrap();
    assert!(write_bundle(&store, &req, &target, &task).is_err());
    assert_eq!(fs::read(&target).unwrap(), b"existing archive");
    assert!(!fs::read_dir(temp.path())
        .unwrap()
        .flatten()
        .any(|item| item.file_name().to_string_lossy().starts_with(".folby-")));
}

#[test]
fn cancellation_cannot_target_another_job_or_interrupt_the_atomic_commit() {
    let (_temp, store, req, target) = fixture();
    let jobs = Exports::default();
    let task = jobs.start(req.job_id.clone()).unwrap();
    assert!(jobs.start(Some("second".into())).is_err());
    assert!(!jobs.stop("other"));
    assert!(jobs.stop("roundtrip"));
    assert_eq!(write_bundle(&store, &req, &target, &task).unwrap(), None);
    assert!(!target.exists());
    drop(task);
    let next = jobs.start(req.job_id.clone()).unwrap();
    write_bundle(&store, &req, &target, &next).unwrap().unwrap();
    assert!(!jobs.stop("roundtrip"));
    assert!(target.is_file());
}

#[test]
fn cancellation_at_flush_and_external_overwrite_both_preserve_target() {
    let (_temp, _store, req, target) = fixture();
    fs::write(&target, "previous").unwrap();
    let jobs = Exports::default();
    let task = jobs.start(req.job_id).unwrap();
    let cancelled = storage::write_export(
        &target,
        |file| {
            file.write_all(b"partial").unwrap();
            assert!(jobs.stop("roundtrip"));
            Ok(())
        },
        || task.commit(),
    );
    assert_eq!(cancelled.unwrap_err(), CANCELLED);
    assert_eq!(fs::read(&target).unwrap(), b"previous");
    let raced = storage::write_export(
        &target,
        |file| {
            file.write_all(b"our output").unwrap();
            fs::write(&target, "another writer").unwrap();
            Ok(())
        },
        || Ok(()),
    );
    assert!(raced.is_err());
    assert_eq!(fs::read(&target).unwrap(), b"another writer");
}
