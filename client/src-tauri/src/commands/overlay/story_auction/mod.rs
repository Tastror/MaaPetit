//! Desktop story queue with opt-in foreground automation.
pub(crate) mod automation;
mod clipboard;
mod preview;

use tauri::WebviewWindow;

pub(crate) fn close(app: &tauri::AppHandle) {
    automation::cancel();
    preview::close(app);
}

fn require_main(window: &WebviewWindow) -> Result<(), &'static str> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("main window required")
    }
}

#[tauri::command]
pub(crate) fn story_auction_copy(
    window: WebviewWindow,
    text: String,
    game_only: bool,
) -> Result<bool, &'static str> {
    require_main(&window)?;
    if game_only && super::win32_overlay::foreground_game_rect().is_none() {
        return Ok(false);
    }
    clipboard::write(&window, &text)?;
    Ok(true)
}

#[tauri::command]
pub(crate) async fn story_auction_preview(
    window: WebviewWindow,
    label: String,
    text: String,
    position: u32,
    total: u32,
) -> Result<(), &'static str> {
    require_main(&window)?;
    preview::show(&window, label, text, position, total).await
}

#[tauri::command]
pub(crate) async fn story_auction_close(window: WebviewWindow) -> Result<(), &'static str> {
    require_main(&window)?;
    preview::dismiss(&window).await;
    Ok(())
}
