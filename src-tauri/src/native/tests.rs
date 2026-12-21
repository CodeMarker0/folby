use super::*;
use tempfile::{tempdir, TempDir};

fn fixture() -> (TempDir, PathBuf, Storage) {
    let temp = tempdir().unwrap();
    let storage = Storage::new(temp.path().join("data")).unwrap();
    let dir = temp.path().join("图片");
    fs::create_dir(&dir).unwrap();
    #[cfg(unix)]
    let dir = fs::canonicalize(dir).unwrap();
    (temp, dir, storage)
}

#[test]
fn mixed_drop_preserves_order_and_images_are_consumable_once() {
    let (_temp, dir, state) = fixture();
    let queue = LaunchQueue::default();
    let image = dir.join("湖 上.webp");
    let doc = dir.join("工作.md");
    fs::write(&image, include_bytes!("../../../examples/插图/湖上.webp")).unwrap();
    fs::write(&doc, "ok").unwrap();
    queue.append([doc.clone(), image.clone(), dir.clone()].into_iter());
    assert!(queue.0.images.lock().unwrap().is_empty());
    let batch = queue.drain(&state).unwrap();
    assert_eq!(batch.len(), 3);
    assert!(batch.iter().all(|item| item.error.is_none()));
    // Windows runners may use an 8.3 alias in TEMP. Verify the actual
    // files in the original order even when the host expands that alias.
    for (item, expected) in batch.iter().zip([&doc, &image, &dir]) {
        assert_eq!(
            fs::canonicalize(&item.path).unwrap(),
            fs::canonicalize(expected).unwrap()
        );
    }
    assert!(batch[2].is_dir);
    let token = batch[1].image.as_ref().unwrap();
    assert_eq!(Uuid::parse_str(token).unwrap().get_version_num(), 4);
    assert!(!serde_json::to_string(&batch).unwrap().contains("base64"));
    assert!(queue.drain(&state).unwrap().is_empty());
    assert!(queue.consume(image.to_str().unwrap()).is_err());
    assert!(queue.consume(&Uuid::new_v4().to_string()).is_err());
    // The selected handle remains the source even if its path is reused.
    fs::rename(&image, dir.join("moved.webp")).unwrap();
    fs::write(&image, b"bad replacement").unwrap();
    let url = queue.consume(token).unwrap();
    assert!(url.starts_with("data:image/webp;base64,"));
    assert!(queue.consume(token).is_err());
}

#[test]
fn localized_notebooks_are_independent_and_preserve_edits_after_upgrade() {
    let (temp, _, state) = fixture();
    let base = temp.path().join("data");
    for (language, folder, title, image) in [
        (None, "Folby 手记", "湖上清晨.md", "插图/湖上.webp"),
        (
            Some("en"),
            "Folby Notebook",
            "Morning Lake.md",
            "assets/lake.webp",
        ),
        (Some("ja"), "Folby ノート", "湖の朝.md", "assets/lake.webp"),
    ] {
        let locale = Locale::parse(language);
        let path = PathBuf::from(samples(&base, &state, locale).unwrap());
        assert_eq!(path.file_name().unwrap(), folder);
        let doc = path.join(title);
        assert!(fs::read_to_string(&doc).unwrap().contains(image));
        assert_eq!(fs::read(path.join(image)).unwrap(), LAKE.1);
        assert!(state.authorized(&doc).is_ok());
        fs::write(&doc, "user edits").unwrap();
        samples(&base, &state, locale).unwrap();
        assert_eq!(fs::read_to_string(doc).unwrap(), "user edits");
    }
    assert_eq!(Locale::parse(Some("zh-CN")), Locale::Zh);
    assert_eq!(Locale::parse(Some("en_US")).text("保存"), "Save");
    assert_eq!(Locale::parse(Some("ja-JP")).text("保存"), "保存");
    assert_eq!(
        Locale::parse(Some("zh-Hant-HK")),
        Locale::parse(Some("zh-TW"))
    );
    assert_eq!(Locale::parse(Some("zh-Hans-HK")), Locale::Zh);
    assert_eq!(Locale::parse(Some("pt_PT")), Locale::parse(Some("pt-BR")));
    assert_eq!(Locale::parse(Some("unknown")).text("保存"), "Save");
    let unlisted = base.join("Folby Notebook Extra");
    fs::create_dir_all(&unlisted).unwrap();
    assert!(state.grant_examples(&unlisted).is_err());
    let outside = temp.path().join(NOTEBOOKS[2].1);
    fs::create_dir_all(&outside).unwrap();
    assert!(state.grant_examples(&outside).is_err());
    let mut roots = std::collections::HashSet::new();
    for (i, (tag, folder, files)) in NOTEBOOKS.iter().enumerate() {
        let lang = Locale::parse(Some(tag));
        assert_eq!(lang, Locale::Pack(i));
        assert!(roots.insert(*folder));
        let path = PathBuf::from(samples(&base, &state, lang).unwrap());
        assert_eq!(path.file_name().unwrap(), *folder);
        for (name, content) in &files[..2] {
            let file = path.join(name);
            assert!(state.authorized(&file).is_ok());
            if i >= 2 {
                assert_eq!(fs::read(&file).unwrap(), *content);
            }
            fs::write(&file, "edited").unwrap();
            samples(&base, &state, lang).unwrap();
            assert_eq!(fs::read_to_string(file).unwrap(), "edited");
        }
        assert_eq!(fs::read(path.join("assets/lake.webp")).unwrap(), LAKE.1);
    }
}

#[test]
fn queue_is_bounded_and_expires_unconsumed_tickets() {
    let (_temp, dir, state) = fixture();
    let queue = LaunchQueue::default();
    let path = dir.join("image.png");
    fs::write(&path, b"\x89PNG\r\n\x1a\n").unwrap();
    queue.append(std::iter::repeat_n(path.clone(), QUEUE_LIMIT * 2));
    assert_eq!(queue.0.pending.lock().unwrap().len(), QUEUE_LIMIT + 1);
    let batch = queue.drain(&state).unwrap();
    assert_eq!(batch.len(), QUEUE_LIMIT + 1);
    assert!(batch.last().unwrap().error.is_some());
    assert!(queue.ticket(&path).is_err());
    let token = batch[0].image.as_ref().unwrap();
    queue.0.images.lock().unwrap()[0].expires = Instant::now();
    assert!(queue.consume(token).is_err());
    assert!(queue.ticket(&path).is_ok());
}

#[test]
fn tickets_reject_remote_devices_directories_oversize_and_disguised_data() {
    let (_temp, dir, _state) = fixture();
    let queue = LaunchQueue::default();
    for name in [
        "https://example.org/image.png",
        "file:///etc/image.png",
        r"\\server\share\image.png",
        r"\\.\NUL.png",
        "//host/share/image.png",
    ] {
        assert!(queue.ticket(Path::new(name)).is_err());
    }
    let folder = dir.join("folder.jpg");
    fs::create_dir(&folder).unwrap();
    assert!(queue.ticket(&folder).is_err());
    let file = dir.join("bad.png");
    fs::write(&file, b"<html>hidden</html>").unwrap();
    let ticket = queue.ticket(&file).unwrap();
    assert!(queue.consume(&ticket).is_err());
    assert!(queue.0.images.lock().unwrap().is_empty());
    fs::File::create(&file)
        .unwrap()
        .set_len(16 * 1024 * 1024 + 1)
        .unwrap();
    assert!(queue.ticket(&file).is_err());
    #[cfg(windows)]
    for device in ["NUL.png", "LPT1.png", "name:stream.jpg", "CON.jpeg"] {
        assert!(queue.ticket(&dir.join(device)).is_err());
    }
}

#[cfg(unix)]
#[test]
fn native_image_selection_refuses_symlinks_and_fifos() {
    use std::{
        ffi::CString,
        os::unix::{ffi::OsStrExt, fs::symlink},
    };
    let (_temp, dir, _state) = fixture();
    let queue = LaunchQueue::default();
    let original = dir.join("original.png");
    let link = dir.join("link.png");
    fs::write(&original, b"\x89PNG\r\n\x1a\n").unwrap();
    symlink(&original, &link).unwrap();
    assert!(queue.ticket(&link).is_err());
    let fifo = dir.join("fifo.png");
    let c_path = CString::new(fifo.as_os_str().as_bytes()).unwrap();
    // SAFETY: c_path is a valid NUL-terminated path inside the test sandbox.
    assert_eq!(unsafe { libc::mkfifo(c_path.as_ptr(), 0o600) }, 0);
    assert!(queue.ticket(&fifo).is_err());
}
