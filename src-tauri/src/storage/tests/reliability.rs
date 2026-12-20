//! Faults an editor can encounter on another program's files or after a crash.
//! Every path is below a fresh, per-test temporary directory.
use super::*;

#[test]
fn older_profile_json_with_a_utf8_signature_preserves_literal_bom_and_grants() {
    let t = Sandbox::new();
    let manuscript = t.open("\u{feff}外部稿件\r\n".as_bytes());
    let s = &t.storage;
    let path = manuscript.to_str().unwrap();
    let old = serde_json::json!({
        "id": "old", "path": path, "version": "v1", "modified": 42,
        "text": "\u{feff}留在正文里的字符\n💡 e\u{301} かきく\n"
    });
    let settings = serde_json::json!({"theme": "dark", "opened": [path], "width": 880});
    let recent = serde_json::json!([{"name": "知行 🌿.md", "path": path, "isDir": false}]);
    let dir = disk::directory(&s.0.data, "drafts").unwrap();
    for (file, value) in [
        (dir.join("draft-old.json"), &old),
        (s.0.data.join("settings.json"), &settings),
        (s.0.data.join("recent.json"), &recent),
    ] {
        fs::write(file, format!("\u{feff}{value}\r\n")).unwrap();
    }
    let next = Storage::new(s.0.data.clone()).unwrap();
    assert_eq!(next.settings().unwrap(), settings);
    assert_eq!(next.recent().unwrap()[0].path, path);
    assert_eq!(next.read(&manuscript).unwrap().text, "外部稿件\n");
    let record = next.draft("old").unwrap();
    assert_eq!(record.text, old["text"]);
    assert_eq!(record.modified, 42);
    assert_eq!(record.bom, None);
    assert_eq!(record.eol, None);
    next.save_draft(record).unwrap();
    assert_eq!(next.draft("old").unwrap().text, old["text"]);
}

#[cfg(windows)]
#[test]
fn a_readable_but_rename_locked_crash_file_is_still_recoverable() {
    use std::os::windows::fs::OpenOptionsExt;
    let t = Sandbox::new();
    let s = &t.storage;
    let dir = disk::directory(&s.0.data, "drafts").unwrap();
    let temp = disk::staging_path(&dir.join("draft-uncommitted.json")).unwrap();
    let latest = draft("uncommitted", None, "唯一一份手稿 💡\n", 3);
    fs::write(&temp, serde_json::to_vec(&latest).unwrap()).unwrap();
    fs::write(
        temp.with_extension("bak"),
        serde_json::to_vec(&draft("uncommitted", None, "较早备份", 1)).unwrap(),
    )
    .unwrap();
    // A virus scanner permits reads but does not share DELETE access.
    let reader = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&temp)
        .unwrap();
    let restart = Storage::new(s.0.data.clone()).unwrap();
    assert_eq!(restart.draft_ids().unwrap(), ["uncommitted"]);
    assert_eq!(restart.draft("uncommitted").unwrap().text, latest.text);
    assert!(temp.exists());
    assert!(restart.remove_draft("uncommitted").is_err());
    assert_eq!(restart.draft("uncommitted").unwrap().text, latest.text);
    drop(reader);
    restart.remove_draft("uncommitted").unwrap();
    assert!(restart.draft_ids().unwrap().is_empty());
}

#[cfg(windows)]
#[test]
fn discarding_a_recovered_copy_also_removes_its_previously_locked_source() {
    use std::os::windows::fs::OpenOptionsExt;
    let t = Sandbox::new();
    let s = &t.storage;
    s.save_draft(draft("work", None, "原来的稿件", 1)).unwrap();
    let dir = s.0.data.join("drafts");
    let temp = disk::staging_path(&dir.join("draft-work.json")).unwrap();
    let latest = draft("work", None, "恢复的稿件", 2);
    fs::write(&temp, serde_json::to_vec(&latest).unwrap()).unwrap();
    let reader = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&temp)
        .unwrap();
    let restart = Storage::new(s.0.data.clone()).unwrap();
    let copies = restart.drafts().unwrap();
    assert_eq!(copies.len(), 2);
    let recovered = copies.iter().find(|item| item.text == latest.text).unwrap();
    assert_ne!(recovered.id, "work");
    assert!(temp.exists());
    assert!(restart.remove_draft(&recovered.id).is_err());
    assert_eq!(restart.draft(&recovered.id).unwrap().text, latest.text);
    drop(reader);
    restart.remove_draft(&recovered.id).unwrap();
    let reopened = Storage::new(s.0.data.clone()).unwrap();
    assert_eq!(reopened.draft_ids().unwrap(), ["work"]);
    assert_eq!(reopened.draft("work").unwrap().text, "原来的稿件");
}

#[test]
fn interrupted_copy_creation_cannot_overwrite_a_concurrent_recovery_record() {
    let t = Sandbox::new();
    let s = &t.storage;
    let first = draft("recovered-existing", None, "已经保存", 1);
    s.save_draft(first).unwrap();
    let path =
        s.0.data
            .join("drafts")
            .join("draft-recovered-existing.json");
    let second = draft("recovered-existing", None, "绝不覆盖", 2);
    assert!(disk::write_new_json(&path, &second, MIB).is_err());
    assert_eq!(s.draft("recovered-existing").unwrap().text, "已经保存");
    assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
}

#[cfg(windows)]
#[test]
fn a_locked_backup_cannot_turn_a_successful_discard_into_a_later_restore() {
    use std::os::windows::fs::OpenOptionsExt;
    let t = Sandbox::new();
    let s = &t.storage;
    s.save_draft(draft("original", None, "现在的内容", 2))
        .unwrap();
    let dir = s.0.data.join("drafts");
    let pending = disk::staging_path(&dir.join("draft-original.json"))
        .unwrap()
        .with_extension("bak");
    fs::write(
        &pending,
        serde_json::to_vec(&draft("original", None, "过去的内容", 1)).unwrap(),
    )
    .unwrap();
    let lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&pending)
        .unwrap();
    assert!(s.remove_draft("original").is_err());
    assert_eq!(s.draft("original").unwrap().text, "现在的内容");
    drop(lock);
    s.remove_draft("original").unwrap();
    assert!(Storage::new(s.0.data.clone())
        .unwrap()
        .draft_ids()
        .unwrap()
        .is_empty());
}

#[test]
fn interrupted_json_stream_does_not_replace_a_recoverable_draft() {
    use serde::ser::SerializeSeq;
    struct Interrupted;
    impl serde::Serialize for Interrupted {
        fn serialize<S: serde::Serializer>(
            &self,
            writer: S,
        ) -> std::result::Result<S::Ok, S::Error> {
            let mut seq = writer.serialize_seq(None)?;
            // Force output past the streaming buffer before returning failure.
            seq.serialize_element(&"草稿".repeat(25_000))?;
            Err(serde::ser::Error::custom("interrupted serialization"))
        }
    }
    let t = Sandbox::new();
    let s = &t.storage;
    s.save_draft(draft("stream", None, "原件", 1)).unwrap();
    let path = s.0.data.join("drafts").join("draft-stream.json");
    let before = fs::read(&path).unwrap();
    assert!(disk::write_json(&path, &Interrupted, MIB).is_err());
    assert_eq!(fs::read(&path).unwrap(), before);
    assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
    assert_eq!(
        Storage::new(s.0.data.clone())
            .unwrap()
            .draft("stream")
            .unwrap()
            .text,
        "原件"
    );
}

#[test]
fn save_and_rename_are_serialized_without_split_history_or_duplicate_files() {
    use std::sync::Barrier;
    for _ in 0..6 {
        let t = Sandbox::new();
        let path = t.open(b"before");
        let s = &t.storage;
        let previous = s.read(&path).unwrap();
        let start = Barrier::new(2);
        let (result, renamed) = std::thread::scope(|threads| {
            let saving = threads.spawn(|| {
                start.wait();
                s.save(&path, "after", Some(&previous.version), None, None, false)
            });
            start.wait();
            let moved = s.rename(&path, "新文件.md").unwrap();
            (saving.join().unwrap(), PathBuf::from(moved))
        });
        assert!(!path.exists());
        assert_eq!(fs::read_dir(&t.docs).unwrap().count(), 1);
        let versions = s.history(&renamed).unwrap();
        let current = s.read(&renamed).unwrap();
        if let Ok(saved) = result {
            assert_eq!(current.text, "after");
            assert_eq!(current.version, saved.version);
            assert_eq!(versions.len(), 1);
            assert_eq!(s.read_history(&renamed, &versions[0].id).unwrap(), "before");
        } else {
            assert_eq!(current.text, "before");
            assert!(versions.is_empty());
        }
    }
}

#[test]
fn loss_of_history_storage_blocks_replacement_but_keeps_draft_and_original() {
    let t = Sandbox::new();
    let s = &t.storage;
    let before = "\u{feff}本来的内容\r\n".as_bytes();
    let path = t.open(before);
    let opened = s.read(&path).unwrap();
    s.save_draft(draft("work", Some(&path), "未保存的内容\n", 2))
        .unwrap();
    // A conflicting regular file prevents creating the snapshot directory,
    // even on a test host running with elevated filesystem privileges.
    let blocked = s.0.data.join("history");
    fs::write(&blocked, b"owned elsewhere").unwrap();
    assert!(s
        .save(
            &path,
            "未保存的内容\n",
            Some(&opened.version),
            Some(true),
            Some(Eol::Crlf),
            false
        )
        .is_err());
    assert_eq!(fs::read(&path).unwrap(), before);
    assert_eq!(fs::read(&blocked).unwrap(), b"owned elsewhere");
    assert_eq!(fs::read_dir(&t.docs).unwrap().count(), 1);
    let next = Storage::new(s.0.data.clone()).unwrap();
    let retry = next.draft("work").unwrap();
    assert_eq!(retry.text, "未保存的内容\n");
    fs::rename(&blocked, s.0.data.join("retained.file")).unwrap();
    next.save(
        &path,
        &retry.text,
        Some(&opened.version),
        retry.bom,
        retry.eol,
        false,
    )
    .unwrap();
    assert_eq!(
        fs::read(&path).unwrap(),
        "\u{feff}未保存的内容\r\n".as_bytes()
    );
    assert_eq!(
        next.read_history(&path, &next.history(&path).unwrap()[0].id)
            .unwrap(),
        opened.text
    );
}

#[test]
fn failure_after_partial_output_never_exposes_a_truncated_destination() {
    use std::io::Write;
    let t = Sandbox::new();
    for existing in [false, true] {
        let dest = t.docs.join("导出结果.zip");
        if existing {
            fs::write(&dest, b"previous archive").unwrap()
        }
        let failure = disk::write_export(
            &dest,
            |file| {
                file.write_all(&vec![0xa5; 128 * 1024]).unwrap();
                Err(disk::error(std::io::ErrorKind::StorageFull.into()))
            },
            || panic!("an interrupted writer must not reach commit"),
        );
        assert!(failure.unwrap_err().contains("磁盘空间不足"));
        if existing {
            assert_eq!(fs::read(&dest).unwrap(), b"previous archive");
        } else {
            assert!(!dest.exists());
        }
        assert_eq!(
            fs::read_dir(&t.docs).unwrap().count(),
            usize::from(existing)
        );
    }
}

#[test]
fn an_external_rename_during_commit_never_recreates_the_old_path() {
    let t = Sandbox::new();
    let path = t.open(b"source");
    let moved = t.docs.join("外部改名.md");
    let result = disk::replace_document(&path, b"editor", Some(b"source"), || {
        std::thread::scope(|scope| {
            scope
                .spawn(|| fs::rename(&path, &moved))
                .join()
                .unwrap()
                .unwrap();
        });
        Ok(())
    });
    assert_eq!(result.unwrap_err(), CONFLICT);
    assert!(!path.exists());
    assert_eq!(fs::read(&moved).unwrap(), b"source");
    assert_eq!(fs::read_dir(&t.docs).unwrap().count(), 1);
}

#[test]
fn equal_size_and_modification_time_do_not_hide_an_external_atomic_swap() {
    let t = Sandbox::new();
    let path = t.open(b"ABCDEF");
    let other = t.docs.join("incoming.md");
    let moved = t.docs.join("moved.md");
    fs::write(&other, b"123456").unwrap();
    let timestamp = fs::metadata(&path).unwrap().modified().unwrap();
    fs::OpenOptions::new()
        .write(true)
        .open(&other)
        .unwrap()
        .set_modified(timestamp)
        .unwrap();
    let result = disk::replace_document(&path, b"editor", Some(b"ABCDEF"), || {
        std::thread::scope(|scope| {
            scope
                .spawn(|| {
                    fs::rename(&path, &moved).unwrap();
                    fs::rename(&other, &path).unwrap();
                })
                .join()
                .unwrap();
        });
        Ok(())
    });
    assert_eq!(result.unwrap_err(), CONFLICT);
    assert_eq!(fs::read(&path).unwrap(), b"123456");
    assert_eq!(fs::read(&moved).unwrap(), b"ABCDEF");
    assert_eq!(fs::read_dir(&t.docs).unwrap().count(), 2);
}

#[test]
fn renamed_unicode_history_survives_deletion_restart_and_a_reused_filename() {
    let t = Sandbox::new();
    let s = &t.storage;
    let first = "\u{feff}e\u{301} é 👩🏾‍🔬 中文\n空行\n\n";
    let bytes = format!("\u{feff}{}", first.replace('\n', "\r\n"));
    let path = t.open(bytes.as_bytes());
    let doc = s.read(&path).unwrap();
    assert_eq!(doc.text, first);
    let saved = s
        .save(
            &path,
            "第 2 版\n",
            Some(&doc.version),
            Some(true),
            Some(Eol::Crlf),
            false,
        )
        .unwrap();
    let id = s.history(&path).unwrap().remove(0).id;
    let renamed = PathBuf::from(s.rename(&path, "稿件 e\u{301} 🖋️.MkDn").unwrap());
    assert_eq!(
        fs::read(&renamed).unwrap(),
        "\u{feff}第 2 版\r\n".as_bytes()
    );
    fs::remove_file(&renamed).unwrap();
    let next = Storage::new(s.0.data.clone()).unwrap();
    assert!(next.history(&path).is_err());
    assert_eq!(
        next.check(&renamed, &saved.version, false).unwrap(),
        "missing"
    );
    assert_eq!(next.read_history(&renamed, &id).unwrap(), first);
    fs::write(&renamed, "另一位作者的新文件").unwrap();
    assert_eq!(
        next.save(
            &renamed,
            "过期编辑",
            Some(&saved.version),
            None,
            None,
            false
        )
        .unwrap_err(),
        CONFLICT
    );
    assert_eq!(fs::read_to_string(&renamed).unwrap(), "另一位作者的新文件");
    assert_eq!(next.history(&renamed).unwrap().len(), 1);
    next.clear_history(Some(&renamed)).unwrap();
    assert!(next.read_history(&renamed, &id).is_err());
    assert_eq!(fs::read_to_string(renamed).unwrap(), "另一位作者的新文件");
}
