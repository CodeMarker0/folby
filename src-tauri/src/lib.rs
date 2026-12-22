mod hosting;
#[cfg(target_os = "macos")]
mod macos;
mod memory;
mod native;
mod pdf;
mod storage;
mod updates;

use native::{LaunchQueue, NativeData};
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, WindowEvent};

fn raise_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        #[cfg(target_os = "macos")]
        let _ = app.show();
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn run() {
    // Finder may emit Opened before Ready invokes the setup callback.
    // Install the path queue at builder time, before native events arrive.
    let builder = tauri::Builder::default()
        .manage(LaunchQueue::default())
        .manage(updates::Updates::default())
        .manage(native::bundle::Exports::default());
    #[cfg(target_os = "macos")]
    let builder = builder.menu(macos::menu).on_menu_event(macos::menu_event);
    let application = builder
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            raise_main(app);
            let paths = args
                .into_iter()
                .skip(1)
                .map(|p| std::path::Path::new(&cwd).join(p));
            native::enqueue(app, paths);
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let base = native::data_root(app.handle())?;
            app.manage(storage::Storage::new(base.clone()).map_err(std::io::Error::other)?);
            app.manage(NativeData(base));
            storage::window::restore(app);
            native::enqueue(
                app.handle(),
                std::env::args_os().skip(1).map(std::path::PathBuf::from),
            );
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::Moved(_)
            | WindowEvent::Resized(_)
            | WindowEvent::ScaleFactorChanged { .. }
            | WindowEvent::CloseRequested { .. } => storage::window::remember(window, event),
            WindowEvent::Destroyed if window.label() == "main" => {
                storage::window::save(window.app_handle());
            }
            WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                native::enqueue(window.app_handle(), paths.iter().cloned());
                let _ = window.emit("drop-hover", false);
            }
            WindowEvent::DragDrop(DragDropEvent::Enter { .. }) => {
                let _ = window.emit("drop-hover", true);
            }
            WindowEvent::DragDrop(DragDropEvent::Leave) => {
                let _ = window.emit("drop-hover", false);
            }
            _ => (),
        })
        .invoke_handler(tauri::generate_handler![
            pdf::export_pdf,
            updates::check_update,
            updates::restore_pending_update,
            updates::install_pending_update,
            hosting::upload_image,
            hosting::fetch_remote_image,
            memory::webview_idle,
            native::launch_files,
            native::set_native_locale,
            native::pick,
            native::pick_save,
            native::publish_html,
            native::bundle::export_bundle,
            native::bundle::cancel_bundle,
            native::starter_folder,
            native::reveal,
            native::browse,
            native::pick_image,
            native::take_image,
            storage::search_folder,
            storage::read_file,
            storage::read_file_bytes,
            storage::save_file,
            storage::transport::supports_binary_write,
            storage::transport::save_file_bytes,
            storage::transport::save_draft_bytes,
            storage::check_file,
            storage::list_folder,
            storage::rename_file,
            storage::get_recent,
            storage::clear_recent,
            storage::load_settings,
            storage::save_settings,
            storage::list_drafts,
            storage::list_draft_ids,
            storage::read_draft,
            storage::save_draft,
            storage::remove_draft,
            storage::save_image,
            storage::read_image,
            storage::read_image_bytes,
            storage::validate_image_data,
            storage::check_asset,
            storage::list_history,
            storage::read_history,
            storage::clear_history
        ])
        .build(tauri::generate_context!())
        .expect("Folby 启动失败");
    application.run(|_app, _event| {
        #[cfg(target_os = "macos")]
        macos::run_event(_app, _event);
    });
}
