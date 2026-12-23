use std::ffi::c_void;
use winsafe::{co, HGLOBAL, HWND};

#[link(name = "user32")]
extern "system" {
    fn SetClipboardData(format: u32, data: *mut c_void) -> *mut c_void;
    fn GetClipboardOwner() -> *mut c_void;
}

fn encode(text: &str) -> Result<Vec<u8>, &'static str> {
    if text.trim().is_empty() || text.contains(['\0', '\r', '\n']) {
        return Err("expected a single line");
    }
    Ok(text
        .encode_utf16()
        .chain([0])
        .flat_map(u16::to_le_bytes)
        .collect())
}

fn owner(window: &tauri::WebviewWindow) -> Result<HWND, &'static str> {
    // SAFETY: Tauri owns this live main HWND for the duration of the command.
    Ok(unsafe { HWND::from_ptr(window.hwnd().map_err(|_| "clipboard unavailable")?.0) })
}

pub(super) fn write(window: &tauri::WebviewWindow, text: &str) -> Result<(), &'static str> {
    publish(&owner(window)?, &encode(text)?)
}

fn publish(owner: &HWND, bytes: &[u8]) -> Result<(), &'static str> {
    const FAILED: &str = "clipboard unavailable";
    // GlobalSize can exceed the requested length. Fill only the allocated prefix
    // before opening or emptying the clipboard.
    let mut memory = HGLOBAL::GlobalAlloc(co::GMEM::MOVEABLE | co::GMEM::ZEROINIT, bytes.len())
        .map_err(|_| FAILED)?;
    {
        let mut block = memory.GlobalLock().map_err(|_| FAILED)?;
        block.as_mut_slice()[..bytes.len()].copy_from_slice(bytes);
    }
    let clipboard = owner.OpenClipboard().map_err(|_| FAILED)?;
    clipboard.EmptyClipboard().map_err(|_| FAILED)?;
    // SAFETY: movable, unlocked UTF-16 buffer. Only transfer ownership on success.
    if unsafe { SetClipboardData(co::CF::UNICODETEXT.raw() as u32, memory.ptr()) }.is_null() {
        return Err(FAILED);
    }
    let _ = memory.leak();
    Ok(())
}

pub(super) fn write_for_paste(
    window: &tauri::WebviewWindow,
    text: &str,
) -> Result<u32, &'static str> {
    let owner = owner(window)?;
    let bytes = encode(text)?;
    publish(&owner, &bytes)?;
    published_sequence(&owner, &bytes)
}

fn published_sequence(owner: &HWND, expected: &[u8]) -> Result<u32, &'static str> {
    // Windows adds synthesized text formats on CloseClipboard. This changes the
    // sequence number, so verify our owner and payload under a fresh read lock.
    const CHANGED: &str = "clipboardChanged";
    for attempt in 0..5 {
        if let Ok(clipboard) = owner.OpenClipboard() {
            // SAFETY: GetClipboardOwner only returns an opaque handle for comparison.
            if unsafe { GetClipboardOwner() } != owner.ptr() {
                return Err(CHANGED);
            }
            let actual = clipboard
                .GetClipboardData(co::CF::UNICODETEXT)
                .map_err(|_| CHANGED)?;
            if !actual.starts_with(expected) {
                return Err(CHANGED);
            }
            return Ok(clipboard.GetClipboardSequenceNumber());
        }
        if attempt < 4 {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }
    Err("clipboard unavailable")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unicode_text_is_little_endian_and_terminated() {
        assert_eq!(
            encode("鱼🐟").unwrap(),
            [0x7c, 0x9c, 0x3d, 0xd8, 0x1f, 0xdc, 0, 0]
        );
        for invalid in ["", " ", "a\0b", "a\nb", "\r"] {
            assert!(encode(invalid).is_err());
        }
    }
}
