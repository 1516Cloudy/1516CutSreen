//! Freeze the desktop once. Both the picker preview and exported pixels come
//! from this same bitmap, so the overlay can never appear in the result.
use super::{pixels::Crop, Mode};
use std::cell::Cell;
use std::mem::size_of;
use std::ptr::{null, null_mut};
use windows_sys::core::w;
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Graphics::{Dwm::*, Gdi::*},
    System::LibraryLoader::GetModuleHandleW,
    UI::{HiDpi::*, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};

pub(super) fn capture(mode: Mode) -> Result<Option<Vec<u8>>, String> {
    // Give the native message queue and DPI setting their own lifetime,
    // separate from Tauri's reusable worker threads and its main window.
    std::thread::Builder::new()
        .name("screen-picker".into())
        .spawn(move || {
            // SAFETY: all Win32 handles, window messages and GDI operations
            // stay on this thread, in physical (per-monitor) coordinates.
            unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
            let screen = Screen::freeze()?;
            let selection = screen.pick(mode)?;
            selection.map(|crop| screen.png(crop)).transpose()
        })
        .map_err(|e| format!("无法启动截图线程：{e}"))?
        .join()
        .map_err(|_| "截图线程意外退出。".to_string())?
}

struct Screen {
    origin: (i32, i32),
    size: (i32, i32),
    dc: HDC,
    bitmap: HBITMAP,
    previous: HGDIOBJ,
    pixels: *mut u8,
}

impl Drop for Screen {
    fn drop(&mut self) {
        // SAFETY: put back the DC's stock bitmap before freeing the DIB.
        unsafe {
            if !self.previous.is_null() {
                SelectObject(self.dc, self.previous);
            }
            if !self.bitmap.is_null() {
                DeleteObject(self.bitmap);
            }
            if !self.dc.is_null() {
                DeleteDC(self.dc);
            }
        }
    }
}

impl Screen {
    fn freeze() -> Result<Self, String> {
        // SAFETY: the desktop DC is released on every path after acquisition.
        // Screen owns the compatible DC and the bitmap, including on failure.
        unsafe {
            let (x, y) = (
                GetSystemMetrics(SM_XVIRTUALSCREEN),
                GetSystemMetrics(SM_YVIRTUALSCREEN),
            );
            let (width, height) = (
                GetSystemMetrics(SM_CXVIRTUALSCREEN),
                GetSystemMetrics(SM_CYVIRTUALSCREEN),
            );
            if width <= 0 || height <= 0 || i64::from(width) * i64::from(height) > 128_000_000 {
                return Err("当前桌面尺寸不支持截图。".into());
            }
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height, // top-down rows
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB,
                    ..Default::default()
                },
                ..Default::default()
            };
            DwmFlush();
            let desktop = GetDC(null_mut());
            if desktop.is_null() {
                return Err("无法打开桌面。".into());
            }
            let mut pixels = null_mut();
            let mut screen = Self {
                origin: (x, y),
                size: (width, height),
                dc: CreateCompatibleDC(desktop),
                bitmap: CreateDIBSection(
                    desktop,
                    &info,
                    DIB_RGB_COLORS,
                    &mut pixels,
                    null_mut(),
                    0,
                ),
                previous: null_mut(),
                pixels: pixels.cast(),
            };
            if !screen.dc.is_null() && !screen.bitmap.is_null() && !screen.pixels.is_null() {
                screen.previous = SelectObject(screen.dc, screen.bitmap);
            }
            let copied = !screen.previous.is_null()
                && BitBlt(
                    screen.dc,
                    0,
                    0,
                    width,
                    height,
                    desktop,
                    x,
                    y,
                    SRCCOPY | CAPTUREBLT,
                ) != 0
                && GdiFlush() != 0;
            ReleaseDC(null_mut(), desktop);
            if !copied {
                return Err("无法读取桌面图像，请检查显示设备。".into());
            }
            Ok(screen)
        }
    }

    fn png(&self, crop: Crop) -> Result<Vec<u8>, String> {
        let stride = self.size.0 as usize * 4;
        // SAFETY: the 32-bit top-down DIB has no row padding and remains
        // allocated until Screen::drop. Only the initial BitBlt writes to it.
        let pixels =
            unsafe { std::slice::from_raw_parts(self.pixels, stride * self.size.1 as usize) };
        crop.encode(pixels, stride)
    }

    fn pick(&self, mode: Mode) -> Result<Option<Crop>, String> {
        let mut windows = Vec::new();
        // SAFETY: EnumWindows invokes the callback synchronously and finishes
        // before the overlay is added to the desktop's window list.
        if mode == Mode::Window
            && unsafe {
                EnumWindows(
                    Some(collect_window),
                    (&mut windows as *mut Vec<RECT>) as LPARAM,
                )
            } == 0
        {
            return Err("无法列出当前窗口。".into());
        }
        let picker = Picker {
            screen: self,
            windows: (mode == Mode::Window).then_some(windows),
            anchor: Cell::new(None),
            selection: Cell::new(None),
        };
        // SAFETY: the private window borrows picker only on this thread. Its
        // GWLP_USERDATA pointer is cleared before the stack frame unwinds.
        unsafe {
            let class = WNDCLASSW {
                lpfnWndProc: Some(window_proc),
                hInstance: GetModuleHandleW(null()),
                hCursor: LoadCursorW(null_mut(), IDC_CROSS),
                lpszClassName: w!("CutScreen1516Picker"),
                ..Default::default()
            };
            if RegisterClassW(&class) == 0 {
                return Err("无法初始化截图选区。".into());
            }
            let hwnd = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                class.lpszClassName,
                w!("1516截图"),
                WS_POPUP,
                self.origin.0,
                self.origin.1,
                self.size.0,
                self.size.1,
                null_mut(),
                null_mut(),
                class.hInstance,
                null(),
            );
            if hwnd.is_null() {
                UnregisterClassW(class.lpszClassName, class.hInstance);
                return Err("无法创建截图选区。".into());
            }
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, (&picker as *const Picker) as isize);
            if GetWindowLongPtrW(hwnd, GWLP_USERDATA) == 0 {
                DestroyWindow(hwnd);
                UnregisterClassW(class.lpszClassName, class.hInstance);
                return Err("无法初始化截图窗口。".into());
            }
            picker.update();
            ShowWindow(hwnd, SW_SHOW);
            SetForegroundWindow(hwnd);
            let mut msg = MSG::default();
            let result = loop {
                match GetMessageW(&mut msg, null_mut(), 0, 0) {
                    -1 => break Err("选取截图时出现系统错误。".into()),
                    0 if msg.wParam == 1 => break Ok(picker.selection.get()),
                    0 => break Ok(None),
                    _ => {
                        DispatchMessageW(&msg);
                    }
                }
            };
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            DestroyWindow(hwnd);
            UnregisterClassW(class.lpszClassName, class.hInstance);
            result
        }
    }
}

/// Enumerated in desktop z-order. Ignore invisible, minimized, cloaked and
/// click-through windows. Prefer DWM's bounds without invisible resize margins.
unsafe extern "system" fn collect_window(hwnd: HWND, data: LPARAM) -> i32 {
    unsafe {
        if IsWindowVisible(hwnd) == 0
            || IsIconic(hwnd) != 0
            || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TRANSPARENT != 0
        {
            return 1;
        }
        let mut cloaked = 0u32;
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED as u32,
            (&mut cloaked as *mut u32).cast(),
            size_of::<u32>() as u32,
        );
        if cloaked != 0 {
            return 1;
        }
        let mut bounds = RECT::default();
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS as u32,
            (&mut bounds as *mut RECT).cast(),
            size_of::<RECT>() as u32,
        ) >= 0
            || GetWindowRect(hwnd, &mut bounds) != 0
        {
            (*(data as *mut Vec<RECT>)).push(bounds);
        }
    }
    1
}

struct Picker<'a> {
    screen: &'a Screen,
    windows: Option<Vec<RECT>>,
    anchor: Cell<Option<(i32, i32)>>,
    selection: Cell<Option<Crop>>,
}

impl Picker<'_> {
    fn cursor(&self) -> Option<(i32, i32)> {
        let mut point = POINT::default();
        if unsafe { GetCursorPos(&mut point) } == 0 {
            return None;
        }
        Some((
            point.x - self.screen.origin.0,
            point.y - self.screen.origin.1,
        ))
    }

    fn update(&self) -> bool {
        let Some(cursor) = self.cursor() else {
            return false;
        };
        let size = self.screen.size;
        let next = if let Some(windows) = &self.windows {
            let (x, y) = self.screen.origin;
            windows
                .iter()
                .filter_map(|r| {
                    Crop::between(
                        (r.left.saturating_sub(x), r.top.saturating_sub(y)),
                        (r.right.saturating_sub(x), r.bottom.saturating_sub(y)),
                        size,
                    )
                })
                .find(|r| r.contains(cursor))
        } else {
            self.anchor.get().and_then(|start| {
                // The physical pointer cannot move past the desktop edge.
                // Allow a drag to include the final row and column.
                let edge = |(x, y)| {
                    (
                        if x == size.0 - 1 { size.0 } else { x },
                        if y == size.1 - 1 { size.1 } else { y },
                    )
                };
                Crop::between(edge(start), edge(cursor), size)
            })
        };
        self.selection.replace(next) != next
    }

    unsafe fn paint(&self, hwnd: HWND) {
        let mut ps = PAINTSTRUCT::default();
        let (w, h) = self.screen.size;
        // SAFETY: both source and destination DCs are valid for the duration
        // of this WM_PAINT. Borrowed stock brushes are owned by the system.
        unsafe {
            let dc = BeginPaint(hwnd, &mut ps);
            FillRect(dc, &ps.rcPaint, GetStockObject(BLACK_BRUSH));
            let dim = BLENDFUNCTION {
                SourceConstantAlpha: 150,
                ..Default::default()
            };
            GdiAlphaBlend(dc, 0, 0, w, h, self.screen.dc, 0, 0, w, h, dim);
            if let Some(Crop { x, y, w, h }) = self.selection.get() {
                BitBlt(dc, x, y, w, h, self.screen.dc, x, y, SRCCOPY);
                let border = RECT {
                    left: x,
                    top: y,
                    right: x + w,
                    bottom: y + h,
                };
                FrameRect(dc, &border, GetStockObject(WHITE_BRUSH));
            }
            EndPaint(hwnd, &ps);
        }
    }
}

unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, key: WPARAM, data: LPARAM) -> LRESULT {
    // SAFETY: this class is only used in pick(). No mutable references are
    // held across calls into Win32, which may synchronously reenter this proc.
    unsafe {
        let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const Picker;
        let Some(picker) = ptr.as_ref() else {
            return DefWindowProcW(hwnd, msg, key, data);
        };
        match msg {
            WM_PAINT => picker.paint(hwnd),
            WM_KEYDOWN if key == VK_ESCAPE as usize => PostQuitMessage(0),
            WM_CLOSE | WM_RBUTTONDOWN | WM_DISPLAYCHANGE | WM_CANCELMODE => PostQuitMessage(0),
            WM_ACTIVATEAPP if key == 0 => PostQuitMessage(0),
            WM_LBUTTONDOWN => {
                picker.anchor.set(picker.cursor());
                SetCapture(hwnd);
            }
            WM_MOUSEMOVE => {
                if picker.update() {
                    InvalidateRect(hwnd, null(), 0);
                }
            }
            WM_LBUTTONUP if picker.anchor.get().is_some() => {
                picker.update();
                ReleaseCapture();
                PostQuitMessage(1);
            }
            _ => return DefWindowProcW(hwnd, msg, key, data),
        }
    }
    0
}

#[cfg(test)]
#[path = "windows_desktop_test.rs"]
mod desktop_test;
