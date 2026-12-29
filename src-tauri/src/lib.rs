mod certificates;

#[cfg(desktop)]
use tauri::{menu::{Menu, MenuItem, Submenu}, AppHandle, Manager};

#[tauri::command]
fn open_certificate_folder() -> Result<(), String> { certificates::open_folder() }

#[tauri::command]
fn toggle_fullscreen(window: tauri::WebviewWindow) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        let fullscreen = !window.is_fullscreen().map_err(|error| error.to_string())?;
        window.set_fullscreen(fullscreen).map_err(|error| error.to_string())?;
        Ok(fullscreen)
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        Ok(true)
    }
}

#[cfg(desktop)]
fn build_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(app, "open_certificates", "Open certificate folder", true, None::<&str>)?;
    let fullscreen = MenuItem::with_id(app, "toggle_fullscreen", "Toggle fullscreen", true, Some("F11"))?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, Some("CmdOrCtrl+Q"))?;
    let file = Submenu::with_items(app, "File", true, &[&open, &fullscreen, &quit])?;
    Menu::with_items(app, &[&file])
}

#[cfg(desktop)]
fn handle_menu(app: &AppHandle, id: &str) {
    match id {
        "open_certificates" => { let _ = certificates::open_folder(); }
        "toggle_fullscreen" => if let Some(window) = app.get_webview_window("main") { let current = window.is_fullscreen().unwrap_or(false); let _ = window.set_fullscreen(!current); },
        "quit" => app.exit(0),
        _ => {}
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        .menu(|app| build_menu(app))
        .on_menu_event(|app, event| handle_menu(app, event.id().as_ref()));
    builder
        .invoke_handler(tauri::generate_handler![certificates::export_certificate, open_certificate_folder, toggle_fullscreen])
        .run(tauri::generate_context!())
        .expect("error while running Mighty Builders Construction");
}
