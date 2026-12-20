//! A bounded, cancellable scan of on-disk text. No indexing, opening tabs,
//! granting new paths or mutating the recent list.

use super::{access, disk, documents, local, Result, Storage, MIB};
use regex::{Regex, RegexBuilder};
use serde::Serialize;
use std::{
    collections::VecDeque,
    fs,
    path::{Path, PathBuf},
    sync::atomic::Ordering,
    time::{Duration, Instant},
};

const MAX_MATCHES: usize = 300;
const MAX_FILES: usize = 3_000;
const MAX_BYTES: usize = 128 * MIB;
const MAX_FILE_SIZE: usize = 8 * MIB;
const MAX_ENTRIES: usize = 20_000;
const MAX_DIRECTORIES: usize = 1_024;
const MAX_DEPTH: usize = 12;
const MAX_PATH_BYTES: usize = 4_096;
const MAX_QUERY_CHARS: usize = 256;
const TIMEOUT: Duration = Duration::from_secs(6);

#[derive(Serialize, Debug, Default)]
pub struct SearchResults {
    pub(super) matches: Vec<Hit>,
    pub(super) truncated: bool,
    pub(super) scanned: usize,
}

#[derive(Serialize, Debug)]
pub(super) struct Hit {
    pub(super) path: String,
    pub(super) name: String,
    pub(super) line: usize,
    pub(super) from: usize,
    pub(super) to: usize,
    pub(super) excerpt: String,
}

struct Search<'a> {
    storage: &'a Storage,
    generation: u64,
    started: Instant,
    local: local::Folder,
    pattern: Regex,
    bytes_left: usize,
    files_left: usize,
    entries_left: usize,
    dirs_left: usize,
    results: SearchResults,
}

struct Candidate {
    name: String,
    size: u64,
    folder: bool,
}

impl Storage {
    pub(super) fn start_search(&self) -> u64 {
        self.0
            .search_generation
            .fetch_add(1, Ordering::Relaxed)
            .wrapping_add(1)
    }

    pub(super) fn search(
        &self,
        path: &Path,
        query: &str,
        case_sensitive: bool,
        generation: u64,
    ) -> Result<SearchResults> {
        let authorized_root = self.granted_folder(path)?;
        if query.is_empty() {
            return Ok(SearchResults::default());
        }
        if query.chars().take(MAX_QUERY_CHARS + 1).count() > MAX_QUERY_CHARS {
            return Err(format!("请将搜索内容缩短至 {MAX_QUERY_CHARS} 个字符以内"));
        }
        let query = query.replace("\r\n", "\n").replace('\r', "\n");
        // Escape unconditionally. Unicode simple case folding maps matches
        // back to the original text, including case pairs of unequal byte size.
        let pattern = RegexBuilder::new(&regex::escape(&query))
            .case_insensitive(!case_sensitive)
            .build()
            .map_err(|_| "无法处理这个搜索词")?;
        let local = local::Folder::new(path, &authorized_root)?;
        let root = self.resolve_authorized(path, true)?;
        let mut search = Search {
            storage: self,
            generation,
            started: Instant::now(),
            local,
            pattern,
            bytes_left: MAX_BYTES,
            files_left: MAX_FILES,
            entries_left: MAX_ENTRIES,
            dirs_left: MAX_DIRECTORIES - 1,
            results: SearchResults::default(),
        };
        search.walk(root)?;
        Ok(search.results)
    }
}

impl Search<'_> {
    fn stopped(&mut self) -> bool {
        if self.storage.0.search_generation.load(Ordering::Relaxed) != self.generation
            || self.started.elapsed() > TIMEOUT
        {
            self.results.truncated = true;
            return true;
        }
        false
    }

    // Breadth first. Sort each directory independently, retaining just the
    // names, not an arbitrarily large vector of absolute descendant paths.
    fn walk(&mut self, root: PathBuf) -> Result<()> {
        let mut pending = VecDeque::from([(root, 0usize)]);
        while let Some((folder, depth)) = pending.pop_front() {
            if self.stopped() || self.entries_left == 0 {
                self.results.truncated = true;
                break;
            }
            let entries = match self.children(&folder) {
                Ok(entries) => entries,
                Err(error) if depth == 0 => return Err(error),
                Err(_) => {
                    self.results.truncated = true;
                    continue;
                }
            };
            for entry in entries {
                if self.stopped() {
                    return Ok(());
                }
                let path = folder.join(&entry.name);
                if disk::str_path(&path)?.len() > MAX_PATH_BYTES {
                    self.results.truncated = true;
                    continue;
                }
                if entry.folder {
                    if depth == MAX_DEPTH || self.dirs_left == 0 {
                        self.results.truncated = true;
                        continue;
                    }
                    self.dirs_left -= 1;
                    pending.push_back((path, depth + 1));
                } else if self.files_left == 0
                    || self.bytes_left == 0
                    || !self.scan_file(&path, &entry)
                {
                    self.results.truncated = true;
                    return Ok(());
                }
            }
        }
        Ok(())
    }

    fn children(&mut self, folder: &Path) -> Result<Vec<Candidate>> {
        if !self
            .local
            .includes(&fs::symlink_metadata(folder).map_err(disk::error)?)
        {
            return Err(super::DENIED.into());
        }
        let folder = self.storage.resolve_authorized(folder, true)?;
        let mut entries = vec![];
        for item in fs::read_dir(folder).map_err(disk::error)? {
            if self.entries_left == 0 || self.stopped() {
                self.results.truncated = true;
                break;
            }
            self.entries_left -= 1;
            let Ok(item) = item else {
                self.results.truncated = true;
                continue;
            };
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            let Ok(meta) = item.metadata() else {
                self.results.truncated = true;
                continue;
            };
            if !access::visible(&name, &meta)
                || !(meta.is_dir() || (meta.is_file() && access::markdown(Path::new(&name))))
            {
                continue;
            }
            if !self.local.includes(&meta) {
                self.results.truncated = true;
                continue;
            }
            entries.push(Candidate {
                name,
                size: meta.len(),
                folder: meta.is_dir(),
            });
        }
        entries.sort_by_cached_key(|entry| (entry.folder, entry.name.to_lowercase()));
        Ok(entries)
    }

    // A false return means the result set is full, not that a single file
    // was unreadable. Unreadable and oversized candidates don't hide later hits.
    fn scan_file(&mut self, path: &Path, candidate: &Candidate) -> bool {
        let limit = self.bytes_left.min(MAX_FILE_SIZE);
        if candidate.size > limit as u64 {
            self.results.truncated = true;
            return true;
        }
        self.files_left -= 1;
        let Ok(meta) = fs::symlink_metadata(path) else {
            self.results.truncated = true;
            return true;
        };
        if !meta.is_file()
            || !self.local.includes(&meta)
            || !access::visible(&candidate.name, &meta)
            || self.storage.document(path).is_err()
        {
            self.results.truncated = true;
            return true;
        }
        let Ok(data) = disk::read_local(path, limit, &self.local) else {
            self.results.truncated = true;
            return true;
        };
        self.bytes_left -= data.len();
        let Ok(text) = documents::plain(data) else {
            self.results.truncated = true;
            return true;
        };
        self.results.scanned += 1;
        collect(
            &mut self.results.matches,
            &self.pattern,
            path,
            &candidate.name,
            &text,
        )
    }
}

fn collect(hits: &mut Vec<Hit>, pattern: &Regex, path: &Path, name: &str, text: &str) -> bool {
    let (mut cursor, mut utf16, mut line) = (0, 0, 1);
    for found in pattern.find_iter(text) {
        if hits.len() == MAX_MATCHES {
            return false;
        }
        // Only walk each prefix once. CodeMirror indexes UTF-16 code units,
        // not UTF-8 bytes or Unicode scalar values.
        for c in text[cursor..found.start()].chars() {
            utf16 += c.len_utf16();
            line += usize::from(c == '\n');
        }
        let from = utf16;
        let start_line = line;
        for c in found.as_str().chars() {
            utf16 += c.len_utf16();
            line += usize::from(c == '\n');
        }
        cursor = found.end();
        hits.push(Hit {
            path: path.to_string_lossy().into_owned(),
            name: name.to_owned(),
            line: start_line,
            from,
            to: utf16,
            excerpt: context(text, found.start(), found.end()),
        });
    }
    true
}

fn context(text: &str, from: usize, to: usize) -> String {
    // Keep context local to the line. Walking only these small windows avoids
    // scanning an entire multi-megabyte line once per hit.
    let mut left = text[..from].chars().rev().take_while(|&c| c != '\n');
    let mut start = from;
    for c in left.by_ref().take(36) {
        start -= c.len_utf8();
    }
    let mut excerpt = String::new();
    if left.next().is_some() {
        excerpt.push('…');
    }
    excerpt.push_str(&text[start..from]);
    let mut right = text[from..to]
        .chars()
        .chain(text[to..].chars().take_while(|&c| c != '\n'));
    excerpt.extend(right.by_ref().take(96));
    if right.next().is_some() {
        excerpt.push('…');
    }
    excerpt.replace(['\n', '\t'], " ")
}
