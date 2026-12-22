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
            &item("about", lang.text("关于 Folby"), None)?,
            &System::separator(app)?,
            &item("preferences", lang.text("偏好设置…"), Some("Cmd+Comma"))?,
            &System::separator(app)?,
            &System::services(app, Some(lang.text("服务")))?,
            &System::separator(app)?,
            &System::hide(app, Some(lang.text("隐藏 Folby")))?,
            &System::hide_others(app, Some(lang.text("隐藏其他应用")))?,
            &System::show_all(app, Some(lang.text("全部显示")))?,
            &System::separator(app)?,
            &item("request-quit", lang.text("退出 Folby"), Some("Cmd+Q"))?,
        ],
    )?;
    let file = Submenu::with_items(
        app,
        lang.text("文件"),
        true,
        &[
            &item("new", lang.text("新建文稿"), Some("Cmd+N"))?,
            &item("open", lang.text("打开文稿…"), Some("Cmd+O"))?,
            &item("open-folder", lang.text("打开文件夹…"), Some("Cmd+Shift+O"))?,
            &System::separator(app)?,
            &item("save", lang.text("保存"), Some("Cmd+S"))?,
            &item("save-as", lang.text("另存为…"), Some("Cmd+Shift+S"))?,
            &System::separator(app)?,
            &item("print", lang.text("系统打印"), Some("Cmd+P"))?,
            &System::separator(app)?,
            &item("close-tab", lang.text("关闭标签页"), Some("Cmd+W"))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        lang.text("编辑"),
        true,
        &[
            &System::undo(app, Some(lang.text("撤销")))?,
            &System::redo(app, Some(lang.text("重做")))?,
            &System::separator(app)?,
            &System::cut(app, Some(lang.text("剪切")))?,
            &System::copy(app, Some(lang.text("复制")))?,
            &System::paste(app, Some(lang.text("粘贴")))?,
            &System::select_all(app, Some(lang.text("全选")))?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        lang.text("显示"),
        true,
        &[&System::fullscreen(app, Some(lang.text("切换全屏")))?],
    )?;
    let window = Submenu::with_id_and_items(
        app,
        WINDOW_SUBMENU_ID,
        lang.text("窗口"),
        true,
        &[
            &System::minimize(app, Some(lang.text("最小化")))?,
            &System::maximize(app, Some(lang.text("缩放")))?,
            &System::separator(app)?,
            &System::bring_all_to_front(app, Some(lang.text("前置全部窗口")))?,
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
        | "print" | "about" => {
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
