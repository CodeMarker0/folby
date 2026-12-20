//! Idle windows still need to run recovery timers. Ask WebView2 to
//! reduce cache pressure without suspending or starving the JavaScript VM.
//! Older runtimes may not provide ICoreWebView2_19; normal editing is safe.
#[tauri::command]
pub fn webview_idle(window: tauri::WebviewWindow, idle: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;
        window
            .with_webview(move |webview| {
                // SAFETY: with_webview invokes this on the owning UI thread.
                // All COM references are scoped to this callback. Both the
                // controller and the optional API are queried fallibly.
                unsafe {
                    let Ok(core) = webview.controller().CoreWebView2() else {
                        return;
                    };
                    let Ok(memory) = core.cast::<ICoreWebView2_19>() else {
                        return;
                    };
                    let level = if idle {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                    } else {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                    };
                    let _ = memory.SetMemoryUsageTargetLevel(level);
                }
            })
            .map_err(|err| err.to_string())?;
    }
    #[cfg(not(windows))]
    let _ = (window, idle);
    Ok(())
}
