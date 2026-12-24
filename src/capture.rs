//! Interactive capture. The caller hides the editor and runs this on a worker.
#[cfg(any(windows, test))]
#[path = "capture/pixels.rs"]
mod pixels;
#[cfg(target_os = "macos")]
#[path = "capture/macos.rs"]
mod platform;
#[cfg(windows)]
#[path = "capture/windows.rs"]
mod platform;

/// Match the maximum image size that the editor can export.
pub(crate) const MAX_PIXELS: u32 = 32_000_000;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Region,
    Window,
}

/// A cancelled selection leaves the current document untouched.
pub fn capture(mode: &str) -> Result<Option<Vec<u8>>, String> {
    let mode = match mode {
        "region" => Mode::Region,
        "window" => Mode::Window,
        _ => return Err("请选择区域截图或窗口截图。".into()),
    };
    #[cfg(any(target_os = "macos", windows))]
    return platform::capture(mode);
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = mode;
        Err("暂时仅支持在 macOS 和 Windows 上截图。".into())
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn rejects_unrecognized_modes_before_opening_the_picker() {
        for mode in ["", "screen", "Region", "region -c"] {
            assert!(super::capture(mode).is_err());
        }
    }
}
