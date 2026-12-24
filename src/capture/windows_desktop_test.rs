//! Exercise the real picker on a disposable runner. Never persist the desktop or log pixels.
use super::*;
use std::{thread, time::Duration};

fn select(mode: Mode, cancel: bool) -> Option<Vec<u8>> {
    let screen = Screen::freeze().unwrap();
    let input = thread::spawn(move || {
        for _ in 0..150 {
            thread::sleep(Duration::from_millis(40));
            // SAFETY: send input only to this test process's own visible picker.
            unsafe {
                let hwnd = FindWindowW(w!("CutScreen1516Picker"), null());
                let mut pid = 0;
                if hwnd.is_null() || IsWindowVisible(hwnd) == 0 {
                    continue;
                }
                GetWindowThreadProcessId(hwnd, &mut pid);
                if pid != std::process::id() {
                    continue;
                }
                if cancel {
                    SendMessageW(hwnd, WM_KEYDOWN, VK_ESCAPE as usize, 0);
                } else {
                    let moved = SetCursorPos(120, 110);
                    if moved == 0 {
                        PostMessageW(hwnd, WM_CLOSE, 0, 0);
                        panic!("Runner has no interactive desktop");
                    }
                    SendMessageW(hwnd, WM_LBUTTONDOWN, 0, 0);
                    if mode == Mode::Region {
                        SetCursorPos(280, 190);
                    }
                    SendMessageW(hwnd, WM_LBUTTONUP, 0, 0);
                }
                return;
            }
        }
        panic!("No picker appeared");
    });
    let selection = screen.pick(mode).unwrap();
    input.join().unwrap();
    selection.map(|rect| screen.png(rect).unwrap())
}

#[test]
#[ignore = "moves the pointer on the disposable GitHub-hosted Windows desktop"]
fn desktop_picker() {
    assert_eq!(
        std::env::var("RUNNER_ENVIRONMENT").as_deref(),
        Ok("github-hosted")
    );
    assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
    // SAFETY: this thread owns both the borderless white sample window and the picker.
    unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        const SS_WHITERECT: u32 = 6;
        let sample = CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
            w!("STATIC"),
            w!("Sample document"),
            WS_POPUP | WS_VISIBLE | SS_WHITERECT,
            60,
            60,
            360,
            240,
            null_mut(),
            null_mut(),
            GetModuleHandleW(null()),
            null(),
        );
        assert!(!sample.is_null());
        UpdateWindow(sample);
        thread::sleep(Duration::from_millis(500));
        assert!(select(Mode::Region, true).is_none());
        for (mode, size) in [(Mode::Region, (160, 80)), (Mode::Window, (360, 240))] {
            let png = select(mode, false).expect("picker should return a selection");
            let mut decoder = png::Decoder::new(std::io::Cursor::new(png))
                .read_info()
                .unwrap();
            assert_eq!(decoder.info().size(), size);
            let mut rgb = vec![0; decoder.output_buffer_size().unwrap()];
            decoder.next_frame(&mut rgb).unwrap();
            let white = rgb
                .chunks_exact(3)
                .filter(|pixel| pixel.iter().all(|v| *v >= 245))
                .count();
            assert!(
                white * 3 * 10 > rgb.len() * 9,
                "Expected the white sample window"
            );
            println!("Captured test document, {} x {}", size.0, size.1);
        }
        DestroyWindow(sample);
    }
}
