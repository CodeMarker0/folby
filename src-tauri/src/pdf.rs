//! The webview supplies a suggested name, never a destination. A native
//! save dialog authorizes a single atomic export. The raw WebView2 PDF is
//! kept in a private temporary directory until its completion callback.
#[cfg(any(windows, test))]
use crate::native::Locale;

#[cfg(any(windows, test))]
fn suggested_name(name: &str, locale: Locale) -> String {
    let mut stem = String::new();
    let mut units = 0;
    let mut separated = false;
    // Bound the Windows filename in UTF-16 units, without splitting a scalar.
    for c in name.chars().take(2048) {
        if matches!(c,'\u{feff}'|'\u{200b}'|'\u{200e}'|'\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
        {
            continue;
        }
        if c.is_whitespace() || c.is_control() || r#"<>:"/\|?*"#.contains(c) {
            separated = !stem.is_empty();
            continue;
        }
        units += c.len_utf16() + usize::from(separated);
        if units > 120 {
            break;
        }
        if separated {
            stem.push(' ');
            separated = false;
        }
        stem.push(c);
    }
    let mut clean = stem.trim_matches([' ', '.']);
    if clean.to_ascii_lowercase().ends_with(".pdf") {
        clean = clean[..clean.len() - 4].trim_end_matches([' ', '.']);
    }
    if clean.is_empty() {
        clean = locale.text("未命名文档", "Untitled document", "名称未設定の文書");
    }
    let base = clean
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let reserved = matches!(
        base.as_str(),
        "CON" | "PRN" | "NUL" | "AUX" | "CONIN$" | "CONOUT$" | "CLOCK$"
    ) || matches!(
        base.strip_prefix("COM")
            .or_else(|| base.strip_prefix("LPT")),
        Some("0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³")
    );
    format!("{}{}.pdf", if reserved { "_" } else { "" }, clean)
}

#[cfg(any(windows, test))]
fn is_pdf_target(path: &std::path::Path) -> bool {
    use std::path::Component;
    path.is_absolute()
        && path
            .components()
            .all(|part| !matches!(part, Component::ParentDir))
        && path
            .file_stem()
            .and_then(|s| s.to_str())
            .is_some_and(|s| !s.is_empty() && !s.contains(':'))
        && path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
}

#[cfg(any(windows, test))]
fn checked_copy(input: &mut std::fs::File, output: &mut std::fs::File) -> std::io::Result<()> {
    use std::io::{Error, ErrorKind, Read, Seek, SeekFrom};
    let len = input.metadata()?.len();
    let mut header = [0u8; 5];
    input.read_exact(&mut header)?;
    let mut tail = [0u8; 1024];
    let n = len.min(1024) as usize;
    input.seek(SeekFrom::End(-(n as i64)))?;
    input.read_exact(&mut tail[..n])?;
    if &header != b"%PDF-" || !tail[..n].trim_ascii_end().ends_with(b"%%EOF") {
        return Err(Error::new(ErrorKind::InvalidData, "Incomplete PDF"));
    }
    input.rewind()?;
    if std::io::copy(input, output)? != len {
        return Err(ErrorKind::UnexpectedEof.into());
    }
    Ok(())
}

#[cfg(windows)]
fn render(
    window: &tauri::WebviewWindow,
    out: &mut std::fs::File,
    lang: Locale,
) -> Result<(), String> {
    use std::{sync::mpsc, time::Duration};
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_7},
        PrintToPdfCompletedHandler,
    };
    use windows_core::{Interface, HSTRING};

    let failure = lang.text(
        "无法生成 PDF，请检查 WebView2 版本或改用系统打印",
        "Unable to generate PDF. Update WebView2 or use system printing.",
        "PDF を作成できません。WebView2 を更新するか、システム印刷をお試しください。",
    );
    let dir = tempfile::Builder::new()
        .prefix("folby-pdf-")
        .tempdir()
        .map_err(|_| failure)?;
    let (tx, rx) = mpsc::channel();
    window
        .with_webview(move |webview| {
            let failed = tx.clone();
            // SAFETY: Tauri runs this closure on the owner UI thread. COM
            // interfaces and the wide path are valid for the duration of the
            // call. Only the temporary directory travels back to the writer.
            let start = || -> windows_core::Result<()> {
                unsafe {
                    let core = webview
                        .controller()
                        .CoreWebView2()?
                        .cast::<ICoreWebView2_7>()?;
                    let environment = webview.environment().cast::<ICoreWebView2Environment6>()?;
                    let settings = environment.CreatePrintSettings()?;
                    settings.SetShouldPrintHeaderAndFooter(false)?;
                    settings.SetShouldPrintBackgrounds(true)?;
                    settings.SetPageWidth(210.0 / 25.4)?;
                    settings.SetPageHeight(297.0 / 25.4)?;
                    settings.SetMarginTop(16.0 / 25.4)?;
                    settings.SetMarginRight(11.0 / 25.4)?;
                    settings.SetMarginBottom(18.0 / 25.4)?;
                    settings.SetMarginLeft(11.0 / 25.4)?;
                    let path = HSTRING::from(dir.path().join("article.pdf").as_os_str());
                    let done = PrintToPdfCompletedHandler::create(Box::new(move |status, ok| {
                        // A late completion after timeout drops its directory as well.
                        let _ = tx.send((status.is_ok() && ok).then_some(dir));
                        Ok(())
                    }));
                    core.PrintToPdf(&path, &settings, &done)
                }
            };
            if start().is_err() {
                let _ = failed.send(None);
            }
        })
        .map_err(|_| failure)?;
    // Only the blocking writer waits. The UI event loop must stay available
    // to WebView2 through the callback and to the progress indicator.
    let completed = rx
        .recv_timeout(Duration::from_secs(120))
        .map_err(|error| match error {
            mpsc::RecvTimeoutError::Timeout => lang.text(
                "生成 PDF 超时",
                "PDF export timed out.",
                "PDF 書き出しがタイムアウトしました。",
            ),
            _ => failure,
        })?
        .ok_or(failure)?;
    let mut input =
        std::fs::File::open(completed.path().join("article.pdf")).map_err(|_| failure)?;
    checked_copy(&mut input, out).map_err(|_| failure.to_owned())
}

#[cfg(windows)]
#[tauri::command]
pub async fn export_pdf(
    window: tauri::WebviewWindow,
    name: String,
    locale: Option<String>,
) -> Result<Option<String>, String> {
    static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let lang = Locale::parse(locale.as_deref());
    let _job = BUSY.try_lock().map_err(|_| {
        lang.text(
            "已有导出任务进行中",
            "An export is already running.",
            "書き出し中です。",
        )
    })?;
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title(lang.text("导出 PDF", "Export PDF", "PDF を書き出す"))
        .add_filter("PDF", &["pdf"])
        .set_file_name(suggested_name(&name, lang))
        .save_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path().to_owned();
    if !is_pdf_target(&path) {
        return Err(lang
            .text(
                "请选择 .pdf 文件",
                "Choose a .pdf file.",
                "拡張子が .pdf のファイルを選択してください。",
            )
            .into());
    }
    // Use the same checks as HTML exports, including a second destination
    // fingerprint after rendering. Failure leaves an existing file intact.
    tauri::async_runtime::spawn_blocking(move || {
        crate::storage::write_export(&path, |out| render(&window, out, lang), || Ok(())).map(Some)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(not(windows))]
#[tauri::command]
pub async fn export_pdf(
    window: tauri::WebviewWindow,
    name: String,
    locale: Option<String>,
) -> Result<Option<String>, String> {
    let _ = (window, name, locale);
    Err("Use system printing on this platform.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, path::Path};

    #[test]
    fn names_are_single_components_without_double_extensions_or_dos_devices() {
        for (name, expected) in [
            ("\u{feff}  早晨：湖畔.pdf", "早晨：湖畔.pdf"),
            ("Notes.PDF", "Notes.pdf"),
            ("../..\\製品:第1章?*", "製品 第1章.pdf"),
            (" C++  /  Rust <整理> ", "C++ Rust 整理.pdf"),
            ("CON", "_CON.pdf"),
            ("lpt1.txt", "_lpt1.txt.pdf"),
            ("Com¹.PDF", "_Com¹.pdf"),
            ("NUL .backup", "_NUL .backup.pdf"),
            ("abc\u{202e}txt\u{0}.PDF", "abctxt.pdf"),
        ] {
            let result = suggested_name(name, Locale::Zh);
            assert_eq!(result, expected);
            assert_eq!(Path::new(&result).components().count(), 1);
        }
        assert_eq!(
            suggested_name(" .. * / ", Locale::En),
            "Untitled document.pdf"
        );
        assert_eq!(
            suggested_name("\u{feff}", Locale::Ja),
            "名称未設定の文書.pdf"
        );
        assert_eq!(suggested_name("", Locale::Zh), "未命名文档.pdf");
        let long = suggested_name(&("𠮷".repeat(5000)), Locale::Zh);
        assert_eq!(long, format!("{}.pdf", "𠮷".repeat(60)));
    }

    #[test]
    fn targets_must_be_absolute_pdf_files() {
        let dir = tempfile::tempdir().unwrap();
        assert!(is_pdf_target(&dir.path().join("论文.PDF")));
        for name in [
            "../越界.pdf",
            "旧稿.md",
            "draft.pdf.txt",
            "draft.pdf.",
            ".pdf",
            "image.jpg:tag.pdf",
        ] {
            assert!(!is_pdf_target(&dir.path().join(name)), "{name}");
        }
        assert!(!is_pdf_target(Path::new("relative.pdf")));
    }

    #[test]
    fn incomplete_or_failed_export_never_damages_an_existing_file() {
        let temp = tempfile::tempdir().unwrap();
        let dest = temp.path().join("报告.pdf");
        let input = temp.path().join("staging.pdf");
        fs::write(&dest, b"original").unwrap();
        let export = |raw: &[u8]| {
            fs::write(&input, raw).unwrap();
            crate::storage::write_export(
                &dest,
                |writer| {
                    let mut file = fs::File::open(&input).unwrap();
                    checked_copy(&mut file, writer).map_err(|e| e.to_string())
                },
                || Ok(()),
            )
        };
        for bad in [b"".as_slice(), b"%PDF-1.7\npartial", b"not a pdf\n%%EOF\n"] {
            assert!(export(bad).is_err());
            assert_eq!(fs::read(&dest).unwrap(), b"original");
        }
        let mut good = b"%PDF-1.7\n".to_vec();
        good.resize(4096, 0);
        good.extend_from_slice(b"\n%%EOF\r\n");
        export(&good).unwrap();
        assert_eq!(fs::read(&dest).unwrap(), good);
        assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 2);
    }

    #[test]
    fn concurrent_edits_are_preserved_during_render() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("article.pdf");
        fs::write(&dest, b"previous").unwrap();
        let result = crate::storage::write_export(
            &dest,
            |_writer| {
                fs::write(&dest, b"changed by another application").unwrap();
                Ok(())
            },
            || Ok(()),
        );
        assert!(result.is_err());
        assert_eq!(fs::read(&dest).unwrap(), b"changed by another application");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
