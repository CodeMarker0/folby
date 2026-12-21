//! Reproducible storage microbenchmark. Measurements include actual file
//! flushes and history writes. No editor, renderer or transport is involved.
//!
//! Run from src-tauri with:
//! cargo test --release --lib benchmark_storage -- --ignored --nocapture --test-threads=1
//! Optional environment variables: FOLBY_BENCH_MIB=8, FOLBY_BENCH_RUNS=5,
//! FOLBY_BENCH_EOL=LF (or CRLF). Use one process per size for peak RSS.

use super::*;
use std::{env, fs, hint::black_box, time::Instant};

#[derive(Default)]
struct Samples(Vec<f64>);

impl Samples {
    fn time<T>(&mut self, f: impl FnOnce() -> T) -> T {
        let start = Instant::now();
        let result = black_box(f());
        self.0.push(start.elapsed().as_secs_f64() * 1000.0);
        result
    }

    fn print(mut self, name: &str) {
        self.0.sort_by(f64::total_cmp);
        let n = self.0.len();
        let median = (self.0[(n - 1) / 2] + self.0[n / 2]) / 2.0;
        println!(
            "{name:18} median {median:8.2} ms, max {:8.2} ms",
            self.0[n - 1]
        );
    }
}

fn parameter(key: &str, default: usize, max: usize) -> usize {
    env::var(key)
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(default)
        .clamp(1, max)
}

#[test]
#[ignore = "runs repeated durable writes against temporary long documents"]
fn benchmark_storage() {
    let mib = parameter("FOLBY_BENCH_MIB", 8, 28);
    let runs = parameter("FOLBY_BENCH_RUNS", 5, 20);
    let crlf = env::var("FOLBY_BENCH_EOL").is_ok_and(|s| s == "CRLF");
    let sandbox = tempfile::tempdir().unwrap();
    let store = Storage::new(sandbox.path().join("profile")).unwrap();
    let path = sandbox.path().join("长篇写作 🚲.md");
    {
        let raw = "1. Folby Markdown 编辑器，长文中的一段话。**重点** and [links](./file.md) 🌿\n";
        let line = if crlf {
            raw.replace('\n', "\r\n")
        } else {
            raw.into()
        };
        fs::write(&path, line.repeat(mib * MIB / line.len())).unwrap();
    }
    let path = PathBuf::from(store.grant(path).unwrap());
    let bytes = fs::metadata(&path).unwrap().len();
    println!("storage: {bytes} bytes, {runs} iterations, CRLF={crlf}");
    let mut open = Samples::default();
    let mut json = Samples::default();
    let mut binary = Samples::default();
    let mut check = Samples::default();
    let mut poll = Samples::default();
    let mut save = Samples::default();
    let mut draft_save = Samples::default();
    let mut draft_load = Samples::default();
    for cycle in 0..runs {
        let doc = open.time(|| store.read(&path).unwrap());
        json.time(|| serde_json::to_vec(&doc).unwrap());
        let status = check.time(|| store.check(&path, &doc.version, false).unwrap());
        assert_eq!(status, "unchanged");
        let status = poll.time(|| store.check(&path, &doc.version, true).unwrap());
        assert_eq!(status, "unchanged");
        let (name, version, bom, eol) = (doc.path.clone(), doc.version.clone(), doc.bom, doc.eol);
        let mut packet = binary.time(|| doc.into_bytes().unwrap());
        let offset = packet.iter().position(|b| *b == b'\n').unwrap() + 1;
        packet.drain(..offset);
        let mut text = String::from_utf8(packet).unwrap();
        let marker = if cycle % 2 == 0 { "2" } else { "1" };
        text.replace_range(0..1, marker);
        let saved = save.time(|| {
            store
                .save(&path, &text, Some(&version), Some(bom), Some(eol), false)
                .unwrap()
        });
        assert_ne!(saved.version, version);
        let draft = Draft {
            id: "recovery".into(),
            path: Some(name),
            text,
            version: Some(saved.version),
            modified: disk::now(),
            bom: Some(bom),
            eol: Some(eol),
        };
        draft_save.time(|| store.save_draft(draft).unwrap());
        let draft = draft_load.time(|| store.draft("recovery").unwrap());
        assert!(draft.text.starts_with(marker));
        assert_eq!(fs::metadata(&path).unwrap().len(), bytes);
    }
    let history = store.history(&path).unwrap();
    let retained: u64 = history.iter().map(|v| v.size).sum();
    assert!(retained <= 128 * MIB as u64);
    assert_eq!(
        history.len(),
        runs.min(40).min((128 * MIB as u64 / bytes) as usize)
    );
    assert_eq!(fs::read_dir(sandbox.path()).unwrap().count(), 2);
    println!("history: {} snapshots, {retained} bytes", history.len());
    open.print("read_file");
    json.print("serialize_json");
    binary.print("serialize_binary");
    check.print("check_file");
    poll.print("check_file_quick");
    save.print("save+history");
    draft_save.print("save_draft");
    draft_load.print("load_draft");
}
