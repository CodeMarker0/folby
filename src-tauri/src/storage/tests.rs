use super::*;
use std::fs;
use tempfile::{tempdir, TempDir};

mod reliability;

struct Sandbox {
    root: TempDir,
    storage: Storage,
    docs: PathBuf,
}

impl Sandbox {
    fn new() -> Self {
        let root = tempdir().unwrap();
        let storage = Storage::new(root.path().join("Folby数据")).unwrap();
        let docs = root.path().join("工作 文档");
        fs::create_dir(&docs).unwrap();
        let docs = disk::canonical(&docs).unwrap();
        Self {
            root,
            storage,
            docs,
        }
    }

    fn open(&self, bytes: &[u8]) -> PathBuf {
        let path = self.docs.join("知行 🌿.md");
        fs::write(&path, bytes).unwrap();
        self.storage.grant(&path).unwrap().into()
    }
}

#[test]
fn markdown_round_trip_keeps_bom_endings_and_no_terminal_newline() {
    let sandbox = Sandbox::new();
    let s = &sandbox.storage;
    let path = sandbox.open("\u{feff}第一行\r\n第二行\r\n第三行".as_bytes());
    let doc = s.read(&path).unwrap();
    assert_eq!(doc.text, "第一行\n第二行\n第三行");
    assert!(doc.bom);
    assert_eq!(doc.eol, Eol::Crlf);
    let result = s
        .save(&path, "一\n二\n三", Some(&doc.version), None, None, false)
        .unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "\u{feff}一\r\n二\r\n三");
    assert_eq!(s.check(&path, &result.version, false).unwrap(), "unchanged");
    assert_eq!(s.check(&path, &doc.version, false).unwrap(), "changed");
    assert_eq!(s.read(&path).unwrap().version, result.version);
}

#[test]
fn mixed_legacy_empty_and_explicit_newlines() {
    let sandbox = Sandbox::new();
    let s = &sandbox.storage;
    for (raw, eol, normalized) in [
        ("", Eol::Lf, ""),
        ("\u{feff}", Eol::Lf, ""),
        ("a\rb\rc\r", Eol::Cr, "a\nb\nc\n"),
        ("a\r\nb\nc\r\nd", Eol::Crlf, "a\nb\nc\nd"),
        ("a\nb\r\nc", Eol::Lf, "a\nb\nc"),
    ] {
        let p = sandbox.open(raw.as_bytes());
        let doc = s.read(&p).unwrap();
        assert_eq!(doc.eol, eol);
        assert_eq!(doc.text, normalized);
        s.save(
            &p,
            &doc.text,
            Some(&doc.version),
            None,
            Some(doc.eol),
            false,
        )
        .unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), raw);
        assert!(s.history(&p).unwrap().is_empty());
    }
    let path = sandbox.open(b"plain\ntext\n");
    s.save(&path, "a\nb\n", None, Some(true), Some(Eol::Crlf), true)
        .unwrap();
    assert_eq!(fs::read_to_string(path).unwrap(), "\u{feff}a\r\nb\r\n");
}

#[test]
fn byte_api_preserves_original_body_unicode_and_header_metadata() {
    let t = Sandbox::new();
    for source in [
        "",
        "\u{feff}",
        "\u{feff}\u{feff}真的 BOM\r\n🌱\r\n",
        "\n# title\n\n\"escaped\" \\ \t \n",
        "🔖\r\n行中\r异形\n",
        "\r\r\n\n",
    ] {
        let path = t.open(source.as_bytes());
        let doc = t.storage.read(&path).unwrap();
        let mut expected = serde_json::to_value(&doc).unwrap();
        expected.as_object_mut().unwrap().remove("text");
        let address = doc.text.as_ptr();
        let packet = doc.into_bytes().unwrap();
        assert_eq!(
            address,
            packet.as_ptr(),
            "should reuse the document allocation"
        );
        let line = packet.iter().position(|b| *b == b'\n').unwrap();
        let header: Value = serde_json::from_slice(&packet[..line]).unwrap();
        assert_eq!(header, expected);
        assert_eq!(header["version"], disk::hash(source.as_bytes()));
        assert_eq!(
            &packet[line + 1..],
            source
                .strip_prefix('\u{feff}')
                .unwrap_or(source)
                .replace("\r\n", "\n")
                .replace('\r', "\n")
                .as_bytes()
        );
    }
}

#[test]
fn mixed_endings_round_trip_every_short_permutation() {
    let t = Sandbox::new();
    for mut n in 0..81 {
        let mut text = String::from("\u{feff}");
        for _ in 0..4 {
            text.push_str("字🙂");
            text.push_str(["\r", "\n", "\r\n"][n % 3]);
            n /= 3;
        }
        let path = t.open(text.as_bytes());
        let doc = t.storage.read(&path).unwrap();
        let saved = t
            .storage
            .save(
                &path,
                &doc.text,
                Some(&doc.version),
                Some(doc.bom),
                Some(doc.eol),
                false,
            )
            .unwrap();
        assert_eq!(saved.version, doc.version, "{text:?}");
        assert_eq!(fs::read_to_string(path).unwrap(), text);
    }
}

#[test]
fn quick_poll_cannot_suppress_full_validation_of_a_same_stamp_edit() {
    let t = Sandbox::new();
    let path = t.open(b"same-size-1");
    let s = &t.storage;
    let doc = s.read(&path).unwrap();
    assert_eq!(s.check(&path, &doc.version, true).unwrap(), "unchanged");
    assert_eq!(
        s.check(&path, "another-tab-version", true).unwrap(),
        "changed"
    );
    let modified = fs::metadata(&path).unwrap().modified().unwrap();
    let doc = s.read(&path).unwrap();
    fs::write(&path, "same-size-2").unwrap();
    fs::OpenOptions::new()
        .write(true)
        .open(&path)
        .unwrap()
        .set_modified(modified)
        .unwrap();
    // Even on platforms with coarse timestamps a save checks the real bytes.
    let _ = s.check(&path, &doc.version, true).unwrap();
    assert_eq!(
        s.save(&path, "other", Some(&doc.version), None, None, false)
            .unwrap_err(),
        CONFLICT
    );
    assert_eq!(s.check(&path, &doc.version, false).unwrap(), "changed");
    assert_eq!(s.check(&path, &doc.version, true).unwrap(), "changed");
    assert_eq!(fs::read_to_string(&path).unwrap(), "same-size-2");
}

#[test]
fn polling_recognizes_detached_parent_and_oversize_replacement() {
    let t = Sandbox::new();
    let path = t.open(b"normal");
    let s = &t.storage;
    let doc = s.read(&path).unwrap();
    fs::File::create(&path)
        .unwrap()
        .set_len(MAX_DOCUMENT as u64 + 1)
        .unwrap();
    assert_eq!(s.check(&path, &doc.version, true).unwrap(), "changed");
    fs::remove_file(&path).unwrap();
    fs::remove_dir(&t.docs).unwrap();
    assert_eq!(s.check(&path, &doc.version, false).unwrap(), "missing");
    assert!(s
        .check(&t.root.path().join("ungranted.md"), &doc.version, true)
        .is_err());
}

#[test]
fn new_grant_can_create_empty_document_but_no_blind_overwrite() {
    let t = Sandbox::new();
    let path = t.docs.join("empty.MD");
    let s = &t.storage;
    assert!(s.save(&path, "", None, None, None, false).is_err());
    s.grant(&path).unwrap();
    let saved = s.save(&path, "", None, None, None, false).unwrap();
    assert_eq!(saved.path, path.to_str().unwrap());
    assert_eq!(s.read(&path).unwrap().text, "");
    assert_eq!(
        s.save(&path, "oops", None, None, None, false).unwrap_err(),
        CONFLICT
    );
    assert_eq!(fs::metadata(path).unwrap().len(), 0);
}

#[test]
fn binary_invalid_encoding_and_oversized_document_are_rejected() {
    let t = Sandbox::new();
    for bytes in [b"\xff\xfe\xde\xad".as_slice(), b"abc\0def"] {
        let path = t.open(bytes);
        assert!(t.storage.read(&path).is_err());
        assert!(t.storage.save(&path, "", None, None, None, true).is_err());
        assert_eq!(fs::read(path).unwrap(), bytes);
    }
    let path = t.open(&[]);
    fs::File::create(&path)
        .unwrap()
        .set_len(MAX_DOCUMENT as u64 + 1)
        .unwrap();
    assert!(t.storage.read(&path).is_err());
}

#[test]
fn detects_same_length_external_change_and_external_deletion() {
    let t = Sandbox::new();
    let p = t.open(b"one");
    let s = &t.storage;
    let first = s.read(&p).unwrap();
    fs::write(&p, b"two").unwrap();
    assert_eq!(s.check(&p, &first.version, false).unwrap(), "changed");
    assert_eq!(
        s.save(&p, "mine", Some(&first.version), None, None, false)
            .unwrap_err(),
        CONFLICT
    );
    assert_eq!(fs::read(&p).unwrap(), b"two");
    let saved = s
        .save(&p, "mine", Some(&first.version), None, None, true)
        .unwrap();
    let id = &s.history(&p).unwrap()[0].id;
    assert_eq!(s.read_history(&p, id).unwrap(), "two");
    fs::remove_file(&p).unwrap();
    assert_eq!(s.check(&p, &saved.version, false).unwrap(), "missing");
    assert_eq!(
        s.save(&p, "next", Some(&saved.version), None, None, false)
            .unwrap_err(),
        CONFLICT
    );
    assert!(!p.exists());
    s.save(&p, "next", Some(&saved.version), None, None, true)
        .unwrap();
    assert_eq!(fs::read(&p).unwrap(), b"next");
}

#[test]
fn concurrent_saves_never_silently_clobber() {
    let t = Sandbox::new();
    let p = t.open(b"original");
    let v = t.storage.read(&p).unwrap().version;
    std::thread::scope(|scope| {
        let task = |text| t.storage.save(&p, text, Some(&v), None, None, false);
        let one = scope.spawn(move || task("one"));
        let two = scope.spawn(move || task("two"));
        let results = [one.join().unwrap(), two.join().unwrap()];
        assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
        assert_eq!(
            results
                .iter()
                .filter(|r| r.as_ref().is_err_and(|e| e == CONFLICT))
                .count(),
            1
        );
    });
    assert_eq!(t.storage.history(&p).unwrap().len(), 1);
    assert!(matches!(
        fs::read_to_string(&p).unwrap().as_str(),
        "one" | "two"
    ));
}

#[test]
fn an_unresponsive_document_does_not_block_another_document_commit() {
    use std::{sync::mpsc, time::Duration};
    let t = Sandbox::new();
    let blocked = t.open(b"on another volume");
    let active = t.docs.join("active.md");
    let s = &t.storage;
    s.grant(&active).unwrap();
    let saved = s.save(&active, "initial", None, None, None, false).unwrap();
    let current = s.clone();
    let (send, recv) = mpsc::channel();
    let worker = s
        .coordinate(&[&blocked, &blocked], || {
            let task = std::thread::spawn(move || {
                let output =
                    current.save(&active, "saved", Some(&saved.version), None, None, false);
                let _ = send.send(output);
            });
            recv.recv_timeout(Duration::from_secs(4))
                .expect("unrelated path blocked")?;
            Ok(task)
        })
        .unwrap();
    worker.join().unwrap();
    assert_eq!(fs::read(t.docs.join("active.md")).unwrap(), b"saved");
    assert_eq!(fs::read(blocked).unwrap(), b"on another volume");
}

#[test]
fn external_exclusive_lock_never_loses_the_original_or_invents_history() {
    let t = Sandbox::new();
    let p = t.open(b"original");
    let s = &t.storage;
    let version = s.read(&p).unwrap().version;
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&p)
        .unwrap();
    lock.try_lock().unwrap();
    assert!(s
        .save(&p, "changed", Some(&version), None, None, false)
        .is_err());
    drop(lock);
    assert_eq!(fs::read(&p).unwrap(), b"original");
    assert_eq!(fs::read_dir(&t.docs).unwrap().count(), 1);
    assert!(s.history(&p).unwrap().is_empty());
    s.save(&p, "changed", Some(&version), None, None, false)
        .unwrap();
    assert_eq!(s.history(&p).unwrap().len(), 1);
}

#[cfg(windows)]
#[test]
fn repeated_sharing_violations_do_not_consume_the_history_quota() {
    use std::os::windows::fs::OpenOptionsExt;
    let t = Sandbox::new();
    let p = t.open(b"first");
    let s = &t.storage;
    let written = s.save(&p, "second", None, None, None, true).unwrap();
    let id = s.history(&p).unwrap().remove(0).id;
    // Windows lets us read the file, but refuses the final write/rename.
    let reader = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&p)
        .unwrap();
    for _ in 0..4 {
        assert!(s
            .save(&p, "third", Some(&written.version), None, None, false)
            .is_err());
    }
    drop(reader);
    let versions = s.history(&p).unwrap();
    assert_eq!(versions.len(), 1);
    assert_eq!(versions[0].id, id);
    assert_eq!(fs::read(&p).unwrap(), b"second");
    assert_eq!(fs::read_dir(&t.docs).unwrap().count(), 1);
}

#[test]
fn external_edit_between_flush_and_replace_wins_even_after_prior_confirmation() {
    let t = Sandbox::new();
    let p = t.open(b"before");
    let err = disk::replace_document(&p, b"our version", Some(b"before"), || {
        fs::write(&p, b"theirs").unwrap();
        Ok(())
    })
    .unwrap_err();
    assert_eq!(err, CONFLICT);
    assert_eq!(fs::read(&p).unwrap(), b"theirs");
    assert_eq!(fs::read_dir(&t.docs).unwrap().count(), 1);
}

#[test]
fn pending_history_survives_concurrent_clear_and_detached_volume() {
    let t = Sandbox::new();
    let p = t.open(b"previous");
    let s = &t.storage;
    let reservation = s.begin_snapshot(&p, b"previous").unwrap();
    assert!(s.history(&p).unwrap().is_empty());
    s.clear_history(None).unwrap();
    s.finish_snapshot(reservation, true).unwrap();
    fs::remove_file(&p).unwrap();
    fs::remove_dir(&t.docs).unwrap();
    let versions = s.history(&p).unwrap();
    assert_eq!(versions.len(), 1);
    assert_eq!(s.read_history(&p, &versions[0].id).unwrap(), "previous");
    s.clear_history(Some(&p)).unwrap();
    assert!(s.history(&p).unwrap().is_empty());
}

#[test]
fn aborted_replace_keeps_original_and_cleans_staging_files() {
    let t = Sandbox::new();
    let p = t.open(b"original");
    let err = disk::replace(&p, b"partial", true, || Err("interrupted".into())).unwrap_err();
    assert_eq!(err, "interrupted");
    assert_eq!(fs::read(&p).unwrap(), b"original");
    // A concurrent third-party creation between validation and rename wins.
    let new = p.with_file_name("new.md");
    assert!(disk::replace(&new, b"ours", false, || {
        fs::write(&new, b"theirs").unwrap();
        Ok(())
    })
    .is_err());
    assert_eq!(fs::read(&new).unwrap(), b"theirs");
    assert_eq!(fs::read_dir(&t.docs).unwrap().count(), 2);
}

#[test]
fn readonly_document_is_not_replaced() {
    let t = Sandbox::new();
    let p = t.open(b"skip");
    let original = fs::metadata(&p).unwrap().permissions();
    let mut perms = original.clone();
    perms.set_readonly(true);
    fs::set_permissions(&p, perms).unwrap();
    let result = t.storage.save(&p, "forbidden", None, None, None, true);
    fs::set_permissions(&p, original).unwrap();
    assert!(result.is_err());
    assert_eq!(fs::read(&p).unwrap(), b"skip");
}

#[test]
fn grants_do_not_escape_to_siblings_or_traversal_or_streams() {
    let t = Sandbox::new();
    let s = &t.storage;
    let p = t.open(b"doc");
    let sibling = t.docs.join("sibling.txt");
    fs::write(&sibling, b"secret").unwrap();
    assert!(s.read(&sibling).is_err());
    assert!(s.folder(&t.docs).is_err());
    assert!(s.authorized(&t.docs).is_err());
    assert_eq!(s.authorized(&p).unwrap(), p);
    s.grant(&t.docs).unwrap();
    assert_eq!(s.read(&sibling).unwrap().text, "secret");
    let outside = t.root.path().join("outside.md");
    fs::write(&outside, b"private").unwrap();
    assert!(s.read(&outside).is_err());
    assert!(s.read(&t.docs.join("..").join("outside.md")).is_err());
    for name in [
        "a.html",
        "a.exe",
        #[cfg(windows)]
        "other:stream.md",
        #[cfg(windows)]
        "COM1.md",
        #[cfg(windows)]
        "nul.TXT",
        r"sub\file.md",
        #[cfg(windows)]
        "AUX .txt",
        #[cfg(windows)]
        "CLOCK>.md",
        "file.md.",
        "file.md ",
        "x\n.md",
        "a/../x.md",
        "..",
    ] {
        assert!(s.rename(&p, name).is_err(), "accepted {name:?}");
        assert!(
            s.save(&t.docs.join(name), "", None, None, None, true)
                .is_err(),
            "accepted {name:?}"
        );
    }
    assert_eq!(fs::read(outside).unwrap(), b"private");
}

#[cfg(windows)]
#[test]
fn native_paths_reject_dos_devices_before_touching_filesystem() {
    let t = Sandbox::new();
    for path in [
        r"\\.\pipe\folby-test.md",
        r"\\?\GLOBALROOT\Device\some.md",
        r"C:\notes\aux.md",
        r"C:\archive.txt:secret.md",
        r"C:\notes\COM¹.md",
    ] {
        assert!(t.storage.grant(path).unwrap_err().contains("设备名"));
    }
    let too_long = format!("{}.md", "🌱".repeat(127));
    assert!(t.storage.grant(t.docs.join(too_long)).is_err());
}

#[cfg(windows)]
#[test]
fn windows_reuses_existing_assets_case_and_handles_relative_link_spelling() {
    let t = Sandbox::new();
    let s = &t.storage;
    let p = t.open(b"markdown");
    let other = t.docs.join("README.md");
    fs::write(&other, "linked").unwrap();
    fs::create_dir(t.docs.join("Assets")).unwrap();
    s.grant(&t.docs).unwrap();
    assert_eq!(s.read(&t.docs.join("readme.md")).unwrap().text, "linked");
    let src = s.save_image(&p, PNG).unwrap();
    assert!(src.starts_with("Assets/"));
    assert_eq!(s.read_image(&p, &src).unwrap(), PNG);
}

#[test]
fn long_unicode_paths_support_creation_atomic_replacement_rename_and_history() {
    let t = Sandbox::new();
    let s = &t.storage;
    let mut dir = t.docs.clone();
    for i in 0..14 {
        dir.push(format!("第{i:02}章 轻舟穿过长桥 🛶 草稿修订记录"));
    }
    fs::create_dir_all(&dir).unwrap();
    let path = PathBuf::from(s.grant(dir.join("开场 1.md")).unwrap());
    assert!(path.to_string_lossy().encode_utf16().count() > 260);
    let version = s
        .save(&path, "初稿", None, None, None, false)
        .unwrap()
        .version;
    s.save(&path, "第二版", Some(&version), None, None, false)
        .unwrap();
    let renamed = PathBuf::from(s.rename(&path, "湖畔 🌄.markdown").unwrap());
    let old = &s.history(&renamed).unwrap()[0].id;
    assert_eq!(s.read_history(&renamed, old).unwrap(), "初稿");
    assert_eq!(s.read(&renamed).unwrap().text, "第二版");
}

#[cfg(unix)]
#[test]
fn unix_preserves_permissions_and_valid_non_windows_filenames() {
    use std::os::unix::fs::PermissionsExt;
    let t = Sandbox::new();
    let s = &t.storage;
    let p = t.docs.join("笔记 12:30.md");
    fs::write(&p, "before").unwrap();
    fs::set_permissions(&p, fs::Permissions::from_mode(0o640)).unwrap();
    s.grant(&p).unwrap();
    s.save(&p, "after", None, None, None, true).unwrap();
    assert_eq!(
        fs::metadata(&p).unwrap().permissions().mode() & 0o777,
        0o640
    );
    let new = PathBuf::from(s.rename(&p, "COM1.md").unwrap());
    assert_eq!(s.read(&new).unwrap().text, "after");
}

#[test]
fn folder_is_lazy_sorted_and_filters_non_documents() {
    let t = Sandbox::new();
    let s = &t.storage;
    let folder = t.docs.join("子目录");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("inside.md"), "ok").unwrap();
    fs::create_dir(t.docs.join("node_modules")).unwrap();
    fs::create_dir(t.docs.join(".git")).unwrap();
    for name in [
        "a.txt",
        "B.MARKDOWN",
        "test.mdx",
        "index.html",
        ".hidden.md",
        "a",
    ] {
        fs::write(t.docs.join(name), "").unwrap();
    }
    s.grant(&t.docs).unwrap();
    let entries = s.folder(&t.docs).unwrap();
    let names: Vec<_> = entries.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, ["子目录", "a.txt", "B.MARKDOWN", "test.mdx"]);
    assert_eq!(s.folder(&folder).unwrap()[0].name, "inside.md");
    assert_eq!(s.recent().unwrap().len(), 1);
    assert!(s.recent().unwrap()[0].is_dir);
}

#[test]
fn rename_preserves_history_and_cannot_replace_a_sibling() {
    let t = Sandbox::new();
    let p = t.open(b"v1");
    let s = &t.storage;
    s.save(&p, "v2", None, None, None, true).unwrap();
    let id = &s.history(&p).unwrap()[0].id;
    let other = t.docs.join("occupied.md");
    fs::write(&other, "safe").unwrap();
    assert!(s.rename(&p, "occupied.md").is_err());
    assert_eq!(fs::read_to_string(other).unwrap(), "safe");
    let new = PathBuf::from(s.rename(&p, "春天.txt").unwrap());
    assert_eq!(s.read(&new).unwrap().text, "v2");
    assert_eq!(s.read_history(&new, id).unwrap(), "v1");
    assert_eq!(s.recent().unwrap().len(), 1);
    assert_eq!(s.recent().unwrap()[0].name, "春天.txt");
    assert!(s.document(&p).is_err());
    assert!(!p.exists());
}

#[test]
fn history_is_bounded_scoped_and_clears_only_known_entries() {
    let t = Sandbox::new();
    let p = t.open(b"0");
    let s = &t.storage;
    for i in 1..=42 {
        s.save(&p, &i.to_string(), None, None, None, true).unwrap();
    }
    let history = s.history(&p).unwrap();
    assert_eq!(history.len(), 40);
    assert_eq!(s.read_history(&p, &history[0].id).unwrap(), "41");
    assert_eq!(s.read_history(&p, &history[39].id).unwrap(), "2");
    assert!(s.read_history(&p, "../../recent.json").is_err());
    let other = t.docs.join("other.md");
    fs::write(&other, "other").unwrap();
    s.grant(&other).unwrap();
    s.save(&other, "second", None, None, None, true).unwrap();
    assert!(s.read_history(&other, &history[0].id).is_err());
    let unrelated = s.0.data.join("history").join("foreign.md");
    fs::write(&unrelated, "keep").unwrap();
    s.clear_history(Some(&p)).unwrap();
    assert!(s.history(&p).unwrap().is_empty());
    assert_eq!(s.history(&other).unwrap().len(), 1);
    s.clear_history(None).unwrap();
    assert!(s.history(&other).unwrap().is_empty());
    assert_eq!(fs::read_to_string(unrelated).unwrap(), "keep");
    assert_eq!(fs::read_to_string(p).unwrap(), "42");
}

#[test]
fn recent_paths_restore_and_clear_without_closing_current_tabs() {
    let t = Sandbox::new();
    let p = t.open(b"note");
    t.storage.read(&p).unwrap();
    let base = t.storage.0.data.clone();
    let s = Storage::new(base.clone()).unwrap();
    assert_eq!(s.read(&p).unwrap().text, "note");
    assert!(s.authorized(&t.docs).is_err());
    s.clear_recent().unwrap();
    assert!(s.recent().unwrap().is_empty());
    assert!(s.authorized(&p).is_ok());
    let next = Storage::new(base).unwrap();
    assert!(next.recent().unwrap().is_empty());
    assert!(next.read(&p).is_err());
}

#[test]
fn session_keeps_eighty_open_tabs_independently_of_the_recent_limit() {
    let t = Sandbox::new();
    let s = &t.storage;
    s.grant(&t.docs).unwrap();
    let files: Vec<_> = (0..81)
        .map(|i| t.docs.join(format!("第 {i} 篇.md")))
        .collect();
    for path in &files {
        fs::write(path, "text").unwrap();
    }
    for path in &files[..25] {
        s.read(path).unwrap();
    }
    assert_eq!(s.recent().unwrap().len(), 24);
    s.save_settings(&serde_json::json!({"opened": files}))
        .unwrap();
    s.clear_recent().unwrap();
    let restarted = Storage::new(s.0.data.clone()).unwrap();
    assert!(restarted.document(&files[0]).is_err());
    for path in &files[1..] {
        assert!(restarted.document(path).is_ok());
    }
    assert!(restarted.folder(&t.docs).is_err());
}

#[test]
fn settings_round_trip_reject_invalid_updates_and_tolerate_corruption() {
    let t = Sandbox::new();
    let s = &t.storage;
    assert_eq!(s.settings().unwrap(), serde_json::json!({}));
    let settings = serde_json::json!({"theme":"石墨", "width":720, "recent":["a", "b"]});
    s.save_settings(&settings).unwrap();
    assert!(s.save_settings(&Value::Null).is_err());
    assert_eq!(
        Storage::new(s.0.data.clone()).unwrap().settings().unwrap(),
        settings
    );
    fs::write(s.0.data.join("settings.json"), "{bad").unwrap();
    assert_eq!(s.settings().unwrap(), serde_json::json!({}));
}

#[test]
fn only_authorized_session_entries_survive_clearing_recent_list() {
    let t = Sandbox::new();
    let doc = t.open(b"view");
    let s = &t.storage;
    let unselected = t.docs.join("other.md");
    fs::write(&unselected, "private").unwrap();
    let extra = t.root.path().join("extra");
    fs::create_dir(&extra).unwrap();
    let extra = PathBuf::from(s.grant(extra).unwrap());
    let injection = serde_json::json!({
        "__folbyAccess": [{"path": t.docs, "name": "work", "isDir": true}],
        "root": extra, "opened": [doc, unselected]
    });
    s.save_settings(&injection).unwrap();
    s.clear_recent().unwrap();
    let next = Storage::new(s.0.data.clone()).unwrap();
    assert!(next.recent().unwrap().is_empty());
    assert!(next.settings().unwrap().get("__folbyAccess").is_none());
    assert_eq!(next.read(&doc).unwrap().text, "view");
    assert!(next.folder(&extra).is_ok());
    assert!(next.folder(&t.docs).is_err());
    assert!(next.read(&unselected).is_err());
}

fn draft(id: &str, path: Option<&Path>, text: &str, modified: u64) -> Draft {
    Draft {
        id: id.to_owned(),
        path: path.map(|p| p.to_str().unwrap().to_owned()),
        text: text.to_owned(),
        version: Some("saved-version".into()),
        modified,
        bom: Some(true),
        eol: Some(Eol::Crlf),
    }
}

#[test]
fn autosave_recovery_restores_format_and_exact_file_after_restart() {
    let t = Sandbox::new();
    let p = t.open(b"saved");
    let s = &t.storage;
    s.save_draft(draft("tab-1", Some(&p), "draft", 1)).unwrap();
    s.save_draft(draft("tab-1", Some(&p), "修订\n二", 3))
        .unwrap();
    s.save_draft(draft("untitled_2", None, "未命名", 2))
        .unwrap();
    let broken = s.0.data.join("drafts").join("draft-corrupt.json");
    fs::write(&broken, "{not-json").unwrap();
    let next = Storage::new(s.0.data.clone()).unwrap();
    assert!(next.read(&p).is_err());
    let records = next.drafts().unwrap();
    assert_eq!(records.len(), 2);
    assert_eq!(records[0].text, "修订\n二");
    assert_eq!(records[0].version.as_deref(), Some("saved-version"));
    assert_eq!(records[0].bom, Some(true));
    assert_eq!(records[0].eol, Some(Eol::Crlf));
    assert_eq!(records[1].text, "未命名");
    assert!(records[1].path.is_none());
    assert_eq!(next.read(&p).unwrap().text, "saved");
    assert!(next.folder(&t.docs).is_err());
    next.remove_draft("tab-1").unwrap();
    next.remove_draft("tab-1").unwrap();
    assert_eq!(next.drafts().unwrap().len(), 1);
    assert!(broken.exists());
}

#[test]
fn recovery_lists_ids_only_and_reads_each_record_independently() {
    let t = Sandbox::new();
    let s = &t.storage;
    let p = t.open(b"disk");
    let body = "长文\n\t🌿\"".repeat(120_000);
    s.save_draft(draft("tab-a", Some(&p), &body, 100)).unwrap();
    s.save_draft(draft("tab-b", None, "other", 200)).unwrap();
    let dir = s.0.data.join("drafts");
    let damaged = dir.join("draft-damaged.json");
    fs::write(&damaged, "{").unwrap();
    fs::write(dir.join("draft-invalid.id.json"), "{}").unwrap();
    let restarted = Storage::new(s.0.data.clone()).unwrap();
    let mut keys = restarted.draft_ids().unwrap();
    keys.sort();
    assert_eq!(keys, ["damaged", "tab-a", "tab-b"]);
    assert!(restarted.document(&p).is_err());
    assert!(restarted.draft("../settings").is_err());
    assert!(restarted.draft("damaged").is_err());
    assert_eq!(restarted.draft("tab-b").unwrap().text, "other");
    assert_eq!(restarted.draft("tab-a").unwrap().text, body);
    assert_eq!(restarted.read(&p).unwrap().text, "disk");
    assert!(damaged.exists());
}

#[test]
fn streaming_draft_failure_keeps_the_last_durable_record() {
    let t = Sandbox::new();
    let s = &t.storage;
    s.save_draft(draft("long", None, "previous", 1)).unwrap();
    let path = s.0.data.join("drafts").join("draft-long.json");
    assert!(disk::write_json(&path, &draft("long", None, "partial", 2), 8).is_err());
    assert_eq!(s.draft("long").unwrap().text, "previous");
    assert_eq!(s.draft_ids().unwrap(), ["long"]);
}

#[test]
fn startup_recovers_completed_staging_when_interrupted_before_first_rename() {
    let t = Sandbox::new();
    let data = &t.storage.0.data;
    let dir = disk::directory(data, "drafts").unwrap();
    let primary = dir.join("draft-tab-a.json");
    let temp = disk::staging_path(&primary).unwrap();
    let backup = temp.with_extension("bak");
    fs::write(
        &temp,
        serde_json::to_vec(&draft("tab-a", None, "最新 🌱", 10)).unwrap(),
    )
    .unwrap();
    fs::write(
        &backup,
        serde_json::to_vec(&draft("tab-a", None, "之前", 5)).unwrap(),
    )
    .unwrap();
    let restarted = Storage::new(data.clone()).unwrap();
    assert_eq!(restarted.draft_ids().unwrap(), ["tab-a"]);
    assert_eq!(restarted.draft("tab-a").unwrap().text, "最新 🌱");
    assert!(primary.is_file());
    assert!(!temp.exists());
    assert!(!backup.exists());
}

#[test]
fn abrupt_exit_after_flush_recovers_the_new_draft_and_retains_the_old_one() {
    use std::process::Command;
    const CHILD: &str = "FOLBY_DRAFT_INTERRUPTION_CHILD";
    const GOOD_EXIT: i32 = 73;
    // A fresh copy of this one test process exits without running destructors
    // exactly after the file flush, before the final rename. Only the isolated
    // temporary fixture created by this parent is eligible for the child path.
    if let Some(token) = std::env::var_os(CHILD) {
        let cwd = std::env::current_dir().unwrap();
        assert_eq!(cwd.file_name().unwrap(), token);
        assert!(token.to_string_lossy().starts_with("folby-interrupt-"));
        let path = cwd.join("profile").join("drafts").join("draft-quit.json");
        let replacement = serde_json::to_vec(&draft("quit", None, "last edit 🌿", 2)).unwrap();
        disk::replace(&path, &replacement, true, || std::process::exit(GOOD_EXIT)).unwrap();
        panic!("the process did not exit at the flush checkpoint");
    }

    let root = tempfile::Builder::new()
        .prefix("folby-interrupt-")
        .tempdir()
        .unwrap();
    let profile = root.path().join("profile");
    Storage::new(profile.clone())
        .unwrap()
        .save_draft(draft("quit", None, "previous", 1))
        .unwrap();
    let mut process = Command::new(std::env::current_exe().unwrap());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        process.creation_flags(0x08000000);
    }
    let result = process
        .args(["--exact", "storage::tests::abrupt_exit_after_flush_recovers_the_new_draft_and_retains_the_old_one"])
        .env(CHILD, root.path().file_name().unwrap())
        .current_dir(root.path())
        .output().unwrap();
    assert_eq!(
        result.status.code(),
        Some(GOOD_EXIT),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let restarted = Storage::new(profile).unwrap();
    let recovered = restarted.drafts().unwrap();
    assert_eq!(recovered.len(), 2);
    assert_eq!(recovered[0].text, "last edit 🌿");
    assert_eq!(recovered[1].text, "previous");
}

#[test]
fn windows_backup_alone_is_recovered_and_explicit_discard_does_not_resurrect_it() {
    let t = Sandbox::new();
    let s = &t.storage;
    let dir = disk::directory(&s.0.data, "drafts").unwrap();
    let primary = dir.join("draft-backup.json");
    let backup = disk::staging_path(&primary).unwrap().with_extension("bak");
    let bytes = serde_json::to_vec(&draft("backup", None, "backup contents", 10)).unwrap();
    fs::write(&backup, &bytes).unwrap();
    assert_eq!(s.draft_ids().unwrap(), ["backup"]);
    assert_eq!(s.draft("backup").unwrap().text, "backup contents");
    fs::write(&backup, bytes).unwrap();
    s.remove_draft("backup").unwrap();
    assert!(!backup.exists());
    assert!(Storage::new(s.0.data.clone())
        .unwrap()
        .draft_ids()
        .unwrap()
        .is_empty());
}

#[test]
fn interrupted_later_draft_keeps_both_contents_and_never_imports_partial_or_foreign_files() {
    let t = Sandbox::new();
    let s = &t.storage;
    s.save_draft(draft("working", None, "previous", 1)).unwrap();
    let dir = s.0.data.join("drafts");
    let primary = dir.join("draft-working.json");
    let temp = disk::staging_path(&primary).unwrap();
    fs::write(
        &temp,
        serde_json::to_vec(&draft("working", None, "pending", 2)).unwrap(),
    )
    .unwrap();
    let partial = disk::staging_path(&primary).unwrap();
    fs::write(&partial, "{\"text\":\"interrupted").unwrap();
    let wrong_id = disk::staging_path(&primary).unwrap();
    fs::write(
        &wrong_id,
        serde_json::to_vec(&draft("someone-else", None, "ignore", 2)).unwrap(),
    )
    .unwrap();
    let foreign = dir.join(".draft-working.json.folby-not-a-stamp.tmp");
    fs::write(&foreign, b"do not touch").unwrap();
    let restarted = Storage::new(s.0.data.clone()).unwrap();
    let records = restarted.drafts().unwrap();
    assert_eq!(records.len(), 2);
    assert_eq!(records[0].text, "pending");
    assert!(records[0].id.starts_with("recovered-"));
    assert_eq!(records[1].id, "working");
    assert_eq!(records[1].text, "previous");
    assert_eq!(restarted.draft_ids().unwrap().len(), 2);
    restarted.remove_draft("working").unwrap();
    assert!(partial.exists() && wrong_id.exists());
    assert_eq!(fs::read(foreign).unwrap(), b"do not touch");
}

#[test]
fn draft_paths_cannot_grant_unselected_origins_or_delete_other_files() {
    let t = Sandbox::new();
    let p = t.docs.join("not-granted.md");
    fs::write(&p, "unchanged").unwrap();
    let s = &t.storage;
    assert!(s.save_draft(draft("tab", Some(&p), "oops", 1)).is_err());
    for id in [
        "",
        "..",
        "../recent",
        "file:path",
        r"..\document",
        "⛔",
        "draft.old",
    ] {
        assert!(s.save_draft(draft(id, None, "oops", 2)).is_err());
        assert!(s.remove_draft(id).is_err());
    }
    assert_eq!(fs::read_to_string(p).unwrap(), "unchanged");
}

#[test]
fn local_recovery_and_settings_progress_while_document_writer_is_busy() {
    use std::{sync::mpsc, time::Duration};
    let t = Sandbox::new();
    let s = &t.storage;
    let p = t.open(b"original");
    // An author unplugged an external volume after opening the document.
    fs::remove_file(&p).unwrap();
    fs::remove_dir(&t.docs).unwrap();
    let writer = s.writes().unwrap();
    let worker = s.clone();
    let (send, recv) = mpsc::channel();
    let task = std::thread::spawn(move || {
        worker
            .save_draft(draft("recover", Some(&p), "latest", 1))
            .unwrap();
        worker
            .save_settings(&serde_json::json!({"font":"serif"}))
            .unwrap();
        send.send(()).unwrap();
    });
    let completed = recv.recv_timeout(Duration::from_secs(3));
    drop(writer);
    task.join().unwrap();
    completed.expect("a pending document commit must not block recovery");
    assert_eq!(s.drafts().unwrap()[0].text, "latest");
    assert_eq!(s.settings().unwrap()["font"], "serif");
    s.remove_draft("recover").unwrap();
}

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2YkIAAAAASUVORK5CYII=";

#[test]
fn embedded_preview_checks_exact_mime_and_dimensions() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    assert!(images::validate_data(PNG));
    assert!(!images::validate_data(
        &PNG.replace("image/png", "image/jpeg")
    ));
    assert!(!images::validate_data("data:image/png;base64,iVBORw0KGgo="));
    let mut oversized = decode_image(PNG).unwrap();
    oversized[16..20].copy_from_slice(&90000u32.to_be_bytes());
    let data = format!("data:image/png;base64,{}", STANDARD.encode(oversized));
    assert!(!images::validate_data(&data));
    let t = Sandbox::new();
    let p = t.open(b"base");
    assert!(t.storage.save_image(&p, &data).is_err());
    assert!(!t.docs.join("assets").exists());
}

#[test]
fn paste_is_deduplicated_and_percent_encoded_local_images_work() {
    let t = Sandbox::new();
    let p = t.open(b"markdown");
    let s = &t.storage;
    let src = s.save_image(&p, PNG).unwrap();
    assert!(src.starts_with("assets/folby-") && src.ends_with(".png"));
    assert_eq!(s.save_image(&p, PNG).unwrap(), src);
    assert_eq!(s.read_image(&p, &src).unwrap(), PNG);
    fs::create_dir(t.docs.join("图 片")).unwrap();
    fs::copy(t.docs.join(&src), t.docs.join("图 片").join("s #1.png")).unwrap();
    assert_eq!(s.read_image(&p, "./图%20片/s%20%231.png?v=2").unwrap(), PNG);
    assert_eq!(
        s.read_image(&p, r"%E5%9B%BE%20%E7%89%87\s%20%231.png")
            .unwrap(),
        PNG
    );
    fs::write(t.docs.join(&src), b"foreign").unwrap();
    assert!(s.save_image(&p, PNG).is_err());
    assert_eq!(fs::read(t.docs.join(src)).unwrap(), b"foreign");
}

#[test]
fn old_pasted_images_remain_readable_after_brand_change() {
    let t = Sandbox::new();
    let p = t.open(b"![image](assets/folby-preview.png)");
    let src = t.storage.save_image(&p, PNG).unwrap();
    let legacy = "assets/folby-preview.png";
    fs::rename(t.docs.join(&src), t.docs.join(legacy)).unwrap();
    assert_eq!(t.storage.read_image(&p, legacy).unwrap(), PNG);
    assert_eq!(t.storage.save_image(&p, PNG).unwrap(), src);
    assert_eq!(t.storage.read_image(&p, legacy).unwrap(), PNG);
    assert_eq!(fs::read(p).unwrap(), b"![image](assets/folby-preview.png)");
}

#[test]
fn binary_image_preview_uses_verified_mime_and_preserves_every_byte() {
    let t = Sandbox::new();
    let p = t.open(b"doc");
    let s = &t.storage;
    let bytes = include_bytes!("../../../examples/插图/湖上.webp").as_slice();
    let file = t.docs.join("重命名.png");
    fs::write(&file, bytes).unwrap();
    let packet = s
        .image_source(&p, "重命名.png")
        .unwrap()
        .into_bytes()
        .unwrap();
    assert_eq!(packet.strip_prefix(b"image/webp\n"), Some(bytes));
    fs::write(&file, b"<html>not an image</html>").unwrap();
    assert!(s
        .image_source(&p, "重命名.png")
        .unwrap()
        .into_bytes()
        .is_err());
    assert!(s.image_source(&p, "//remote/secret.png").is_err());
    assert!(s.image_source(&p, "../private.png").is_err());
}

#[test]
fn publication_probe_is_relative_local_only_and_never_changes_access_or_recent() {
    let t = Sandbox::new();
    let p = t.open(b"doc");
    let s = &t.storage;
    let sibling = t.docs.join("其他 文稿.md");
    let photo = t.docs.join("sun.jpg");
    fs::write(&sibling, "safe").unwrap();
    fs::write(&photo, decode_image(PNG).unwrap()).unwrap();
    let before = s.recent().unwrap();
    let note = s
        .probe(&p, "./其他%20文稿.md#heading", AssetKind::Document)
        .unwrap();
    assert!(note.ok && note.extension.is_none());
    let picture = s.probe(&p, "sun.jpg", AssetKind::Image).unwrap();
    assert!(picture.ok);
    assert_eq!(picture.extension, Some("png"));
    assert!(s.read(&sibling).is_err());
    assert!(s.probe(&sibling, "sun.jpg", AssetKind::Image).is_err());
    assert!(s.probe(&p, "sun.jpg", AssetKind::Document).is_err());
    assert!(s.probe(&p, "../sun.jpg", AssetKind::Image).is_err());
    assert!(s
        .probe(&p, "https://example.com/a.png", AssetKind::Image)
        .is_err());
    fs::File::create(sibling)
        .unwrap()
        .set_len(MAX_DOCUMENT as u64 + 1)
        .unwrap();
    assert!(s.probe(&p, "其他 文稿.md", AssetKind::Document).is_err());
    assert_eq!(before, s.recent().unwrap());
}

#[test]
fn parent_images_require_a_common_folder_grant() {
    let t = Sandbox::new();
    let p = t.open(b"main");
    let s = &t.storage;
    let src = s.save_image(&p, PNG).unwrap();
    let child = t.docs.join("child");
    fs::create_dir(&child).unwrap();
    let nested = child.join("child.md");
    fs::write(&nested, "").unwrap();
    s.grant(&nested).unwrap();
    assert!(s.read_image(&nested, &format!("../{src}")).is_err());
    s.grant(&t.docs).unwrap();
    assert_eq!(s.read_image(&nested, &format!("../{src}")).unwrap(), PNG);
    assert!(s.read_image(&nested, &format!("../../{src}")).is_err());
}

#[test]
fn rejects_absolute_network_encoded_traversal_scripts_and_bad_magic() {
    let t = Sandbox::new();
    let p = t.open(b"safe");
    let s = &t.storage;
    fs::write(t.docs.join("fake.png"), b"<script>alert(1)</script>").unwrap();
    fs::write(t.docs.join("bad.svg"), b"<svg/>").unwrap();
    let src = s.save_image(&p, PNG).unwrap();
    for malicious in [
        "../a.png",
        "%2E%2E%2Fa.png",
        "C:/a.png",
        "file:///a.png",
        "bad.svg",
        "fake.png",
        "https://example.org/a.png",
        r"\\server\share\a.png",
        "%5c%5cserver/a.png",
        "a.md:stream.png",
        "/a.png",
        "%ff.png",
        &t.docs.join(&src).to_string_lossy(),
    ] {
        assert!(
            s.read_image(&p, malicious).is_err(),
            "accepted {malicious:?}"
        );
    }
    assert!(s
        .save_image(&p, "data:image/svg+xml;base64,PHN2Zy8+")
        .is_err());
    assert!(s
        .save_image(&p, "data:image/png;base64,not-base64")
        .is_err());
}

#[cfg(any(windows, unix))]
fn link_dir(target: &Path, link: &Path) {
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
    #[cfg(windows)]
    {
        use std::{os::windows::process::CommandExt, process::Command};
        // A local junction works without elevated privileges or Developer Mode.
        let result = Command::new("powershell.exe")
            .creation_flags(0x08000000)
            .env("FOLBY_TEST_LINK", link)
            .env("FOLBY_TEST_TARGET", target)
            .args(["-NoProfile", "-NonInteractive", "-Command",
                "New-Item -ItemType Junction -Path $env:FOLBY_TEST_LINK -Target $env:FOLBY_TEST_TARGET -ErrorAction Stop | Out-Null"])
            .output().unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
    }
}

#[cfg(any(windows, unix))]
#[test]
fn junction_cannot_redirect_documents_new_files_or_pasted_images() {
    let t = Sandbox::new();
    let p = t.open(b"main");
    let s = &t.storage;
    s.grant(&t.docs).unwrap();
    let outside = t.root.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("secret.md"), "safe").unwrap();
    fs::write(outside.join("outside.png"), b"\x89PNG\r\n\x1a\n").unwrap();
    let link = t.docs.join("assets");
    link_dir(&outside, &link);
    assert!(s.read(&link.join("secret.md")).is_err());
    assert!(s.folder(&link).is_err());
    assert!(s
        .save(&link.join("new.md"), "write", None, None, None, true)
        .is_err());
    assert!(s.save_image(&p, PNG).is_err());
    assert!(s.read_image(&p, "assets/outside.png").is_err());
    assert!(ImageSource::selected(&link.join("outside.png")).is_err());
    assert!(s.grant_examples(&link).is_err());
    assert!(s.search(&link, "safe", false, s.start_search()).is_err());
    let result = s.search(&t.docs, "safe", false, s.start_search()).unwrap();
    assert!(result.matches.is_empty());
    assert_eq!(result.scanned, 1);
    assert_eq!(fs::read_dir(outside).unwrap().count(), 2);
}

#[test]
fn search_reports_lf_utf16_positions_in_original_text_with_bom_and_emoji() {
    let t = Sandbox::new();
    let s = &t.storage;
    s.grant(&t.docs).unwrap();
    let raw = "\u{feff}🌿甲\r\n月🌙记 KIwi\r猕猴桃 kIWi\nKiwi🍃";
    let normalized = "🌿甲\n月🌙记 KIwi\n猕猴桃 kIWi\nKiwi🍃";
    let path = t.docs.join("世界.md");
    fs::write(&path, raw).unwrap();
    let result = s.search(&t.docs, "kiwi", false, s.start_search()).unwrap();
    assert_eq!(result.scanned, 1);
    assert!(!result.truncated);
    assert_eq!(result.matches.len(), 3);
    let units = normalized.encode_utf16().collect::<Vec<_>>();
    for (i, hit) in result.matches.iter().enumerate() {
        assert_eq!(hit.line, i + 2);
        assert_eq!(hit.name, "世界.md");
        assert_eq!(hit.path, path.to_string_lossy());
        assert_eq!(
            String::from_utf16(&units[hit.from..hit.to])
                .unwrap()
                .to_lowercase(),
            "kiwi"
        );
        assert!(hit.excerpt.to_lowercase().contains("kiwi"));
    }
    let exact = s.search(&t.docs, "KIwi", true, s.start_search()).unwrap();
    assert_eq!(exact.matches.len(), 1);
    let chinese = s
        .search(&t.docs, "月🌙记", false, s.start_search())
        .unwrap();
    assert_eq!(
        (
            chinese.matches[0].line,
            chinese.matches[0].from,
            chinese.matches[0].to
        ),
        (2, 4, 8)
    );
    let multiline = s
        .search(&t.docs, "甲\r\n月", true, s.start_search())
        .unwrap();
    let hit = &multiline.matches[0];
    assert_eq!((hit.line, hit.from, hit.to), (1, 2, 5));
}

#[test]
fn search_is_literal_and_handles_non_ascii_folding_with_original_offsets() {
    let t = Sandbox::new();
    let s = &t.storage;
    s.grant(&t.docs).unwrap();
    let literal = r".*[abc]\w?+()$^";
    let source = format!("Kilo KILO kilo\n{literal}\nnot-a-match\n");
    fs::write(t.docs.join("test.txt"), &source).unwrap();
    let result = s.search(&t.docs, literal, false, s.start_search()).unwrap();
    assert_eq!(result.matches.len(), 1);
    assert_eq!(result.matches[0].line, 2);
    assert_eq!(result.matches[0].excerpt, literal);
    let result = s.search(&t.docs, "kilo", false, s.start_search()).unwrap();
    assert_eq!(result.matches.len(), 3);
    assert_eq!((result.matches[0].from, result.matches[0].to), (0, 4));
    assert_eq!((result.matches[1].from, result.matches[1].to), (5, 9));
    assert_eq!(result.matches[2].from, 10);
}

#[test]
fn search_is_scoped_deterministic_and_does_not_grant_or_remember_documents() {
    let t = Sandbox::new();
    let s = &t.storage;
    t.open(b"find me");
    assert!(s.search(&t.docs, "find", false, s.start_search()).is_err());
    s.grant(&t.docs).unwrap();
    assert!(s
        .search(t.docs.parent().unwrap(), "find", false, s.start_search())
        .is_err());
    let before = s.recent().unwrap();
    for folder in ["a", "b", "node_modules", ".git"] {
        let dir = t.docs.join(folder);
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join(format!("{folder}.MD")), "find me").unwrap();
    }
    fs::write(t.docs.join(".hidden.md"), "find me").unwrap();
    fs::write(t.docs.join("test.html"), "find me").unwrap();
    let result = s.search(&t.docs, "find", false, s.start_search()).unwrap();
    assert!(!result.truncated);
    assert_eq!(result.scanned, 3);
    assert_eq!(
        result
            .matches
            .iter()
            .map(|m| m.name.as_str())
            .collect::<Vec<_>>(),
        ["知行 🌿.md", "a.MD", "b.MD"]
    );
    assert_eq!(s.recent().unwrap(), before);
    assert!(s
        .search(&t.docs.join(".git"), "find", false, s.start_search())
        .is_err());
    let only = s
        .search(&t.docs.join("a"), "find", false, s.start_search())
        .unwrap();
    assert_eq!(only.matches.len(), 1);
    assert_eq!(only.matches[0].name, "a.MD");
}

#[test]
fn search_skips_invalid_binary_oversized_and_too_deep_candidates() {
    let t = Sandbox::new();
    let s = &t.storage;
    s.grant(&t.docs).unwrap();
    fs::write(t.docs.join("binary.md"), b"\xff\xfesearch").unwrap();
    fs::write(t.docs.join("invalid.md"), b"search\0").unwrap();
    fs::File::create(t.docs.join("oversize.md"))
        .unwrap()
        .set_len(8 * MIB as u64 + 1)
        .unwrap();
    let deep = t.docs.join("d/".repeat(13));
    fs::create_dir_all(&deep).unwrap();
    fs::write(deep.join("too-deep.md"), "search").unwrap();
    fs::write(deep.parent().unwrap().join("reachable.md"), "search").unwrap();
    fs::write(t.docs.join("valid.markdown"), "search").unwrap();
    let result = s
        .search(&t.docs, "search", false, s.start_search())
        .unwrap();
    assert!(result.truncated);
    assert_eq!(result.scanned, 2);
    assert_eq!(result.matches.len(), 2);
    assert_eq!(result.matches[1].name, "reachable.md");
}

#[test]
fn search_bounds_results_context_and_cancels_obsolete_queries() {
    let t = Sandbox::new();
    let s = &t.storage;
    s.grant(&t.docs).unwrap();
    fs::write(t.docs.join("long.md"), "树🌿🌳".repeat(100_000)).unwrap();
    let older = s.start_search();
    let newer = s.start_search();
    let aborted = s.search(&t.docs, "树", false, older).unwrap();
    assert!(aborted.truncated);
    assert_eq!(aborted.scanned, 0);
    let result = s.search(&t.docs, "树", false, newer).unwrap();
    assert!(result.truncated);
    assert_eq!(result.matches.len(), 300);
    assert!(result
        .matches
        .iter()
        .all(|m| m.excerpt.chars().count() <= 134));
    assert_eq!(result.matches[299].from, 299 * 5);
    assert!(s
        .search(&t.docs, &"字".repeat(257), false, s.start_search())
        .is_err());
    let empty = s.search(&t.docs, "", false, s.start_search()).unwrap();
    assert_eq!(empty.scanned, 0);
    assert!(empty.matches.is_empty());
}

#[test]
fn one_mib_round_trip_streams_version_checks_across_chunks() {
    use std::time::Instant;
    let t = Sandbox::new();
    let s = &t.storage;
    let line = "Writing Folby **强调** and [links](./local.md).\n";
    let source = line.repeat(MIB.div_ceil(line.len()));
    let p = t.open(source.as_bytes());
    let start = Instant::now();
    let doc = s.read(&p).unwrap();
    let read_ms = start.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(doc.text, source);
    let start = Instant::now();
    assert_eq!(s.check(&p, &doc.version, false).unwrap(), "unchanged");
    let check_ms = start.elapsed().as_secs_f64() * 1000.0;
    let changed = format!("{source}最后一行\n");
    let start = Instant::now();
    let saved = s
        .save(&p, &changed, Some(&doc.version), None, None, false)
        .unwrap();
    let save_ms = start.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(s.read(&p).unwrap().text, changed);
    assert_eq!(fs::read(&p).unwrap(), changed.as_bytes());
    assert_eq!(s.check(&p, &saved.version, false).unwrap(), "unchanged");
    eprintln!(
        "Document {} bytes | read {read_ms:.2} ms | check {check_ms:.2} ms | save incl. history {save_ms:.2} ms",
        source.len()
    );
}
