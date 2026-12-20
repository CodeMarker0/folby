//! Use a regular menu command for Quit. AppKit's predefined terminate:
//! bypasses the asynchronous close handler that saves or discards each tab.

use crate::{native, raise_main};
use tauri::{
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem as System, Submenu, WINDOW_SUBMENU_ID},
    AppHandle, Emitter, Manager, RunEvent, Wry,
};

pub(super) fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    localized_menu(app, native::Locale::Zh)
}

pub(super) fn localized_menu(app: &AppHandle, lang: native::Locale) -> tauri::Result<Menu<Wry>> {
    let item = |id: &'static str, name: &'static str, key: Option<&'static str>| {
        MenuItem::with_id(app, id, name, true, key)
    };
    let app_menu = Submenu::with_items(
        app,
        "Folby",
        true,
        &[
            &item(
                "about",
                lang.text("关于栖页", "About Folby", "Folby について"),
                None,
            )?,
            &System::separator(app)?,
            &item(
                "preferences",
                lang.text("偏好设置…", "Preferences…", "環境設定…"),
                Some("Cmd+Comma"),
            )?,
            &System::separator(app)?,
            &System::services(app, Some(lang.text("服务", "Services", "サービス")))?,
            &System::separator(app)?,
            &System::hide(
                app,
                Some(lang.text("隐藏栖页", "Hide Folby", "Folby を隠す")),
            )?,
            &System::hide_others(
                app,
                Some(lang.text("隐藏其他应用", "Hide Others", "ほかを隠す")),
            )?,
            &System::show_all(app, Some(lang.text("全部显示", "Show All", "すべてを表示")))?,
            &System::separator(app)?,
            &item(
                "request-quit",
                lang.text("退出栖页", "Quit Folby", "Folby を終了"),
                Some("Cmd+Q"),
            )?,
        ],
    )?;
    let file = Submenu::with_items(
        app,
        lang.text("文件", "File", "ファイル"),
        true,
        &[
            &item(
                "new",
                lang.text("新建文稿", "New Document", "新規文書"),
                Some("Cmd+N"),
            )?,
            &item(
                "open",
                lang.text("打开文稿…", "Open Document…", "文書を開く…"),
                Some("Cmd+O"),
            )?,
            &item(
                "open-folder",
                lang.text("打开文件夹…", "Open Folder…", "フォルダを開く…"),
                Some("Cmd+Shift+O"),
            )?,
            &System::separator(app)?,
            &item("save", lang.text("保存", "Save", "保存"), Some("Cmd+S"))?,
            &item(
                "save-as",
                lang.text("另存为…", "Save As…", "別名で保存…"),
                Some("Cmd+Shift+S"),
            )?,
            &System::separator(app)?,
            &item(
                "close-tab",
                lang.text("关闭标签页", "Close Tab", "タブを閉じる"),
                Some("Cmd+W"),
            )?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        lang.text("编辑", "Edit", "編集"),
        true,
        &[
            &System::undo(app, Some(lang.text("撤销", "Undo", "取り消す")))?,
            &System::redo(app, Some(lang.text("重做", "Redo", "やり直す")))?,
            &System::separator(app)?,
            &System::cut(app, Some(lang.text("剪切", "Cut", "カット")))?,
            &System::copy(app, Some(lang.text("复制", "Copy", "コピー")))?,
            &System::paste(app, Some(lang.text("粘贴", "Paste", "ペースト")))?,
            &System::select_all(app, Some(lang.text("全选", "Select All", "すべてを選択")))?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        lang.text("显示", "View", "表示"),
        true,
        &[&System::fullscreen(
            app,
            Some(lang.text(
                "切换全屏",
                "Toggle Full Screen",
                "フルスクリーンを切り替える",
            )),
        )?],
    )?;
    let window = Submenu::with_id_and_items(
        app,
        WINDOW_SUBMENU_ID,
        lang.text("窗口", "Window", "ウインドウ"),
        true,
        &[
            &System::minimize(app, Some(lang.text("最小化", "Minimize", "しまう")))?,
            &System::maximize(app, Some(lang.text("缩放", "Zoom", "拡大／縮小")))?,
            &System::separator(app)?,
            &System::bring_all_to_front(
                app,
                Some(lang.text("前置全部窗口", "Bring All to Front", "すべてを手前に移動")),
            )?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window])
}

pub(super) fn menu_event(app: &AppHandle, event: MenuEvent) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let id = event.id().as_ref();
    match id {
        "request-quit" => {
            raise_main(app);
            let _ = window.close();
        }
        "new" | "open" | "open-folder" | "save" | "save-as" | "close-tab" | "preferences"
        | "about" => {
            let _ = window.emit("native-command", id);
        }
        _ => (),
    }
}

pub(super) fn run_event(app: &AppHandle, event: RunEvent) {
    match event {
        RunEvent::Opened { urls } => {
            let mut paths = urls
                .into_iter()
                .filter(|u| u.scheme() == "file")
                .filter_map(|url| url.to_file_path().ok())
                .peekable();
            if paths.peek().is_some() {
                native::enqueue(app, paths);
                raise_main(app);
            }
        }
        RunEvent::Reopen { .. } => raise_main(app),
        RunEvent::ExitRequested {
            api,
            code: None | Some(0),
            ..
        } => {
            if let Some(window) = app.get_webview_window("main") {
                api.prevent_exit();
                raise_main(app);
                let _ = window.close();
            }
        }
        _ => (),
    }
}
