#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod capture;
mod outputs;

use outputs::Snapshot;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{
    ipc::Response, AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[derive(Default)]
struct Session {
    capturing: AtomicBool,
    unsaved: AtomicBool,
    serial: AtomicUsize,
    pending_pins: Mutex<HashMap<String, Vec<u8>>>,
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("请从主窗口操作".into())
    }
}

fn present(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

#[tauri::command]
async fn take_screenshot(
    window: WebviewWindow,
    state: State<'_, Session>,
    mode: String,
) -> Result<Response, String> {
    main_only(&window)?;
    if state.capturing.swap(true, Ordering::AcqRel) {
        return Err("正在截图，请先完成当前选区".into());
    }
    let minimized = window.is_minimized().unwrap_or(false);
    let pins: Vec<_> = window
        .webview_windows()
        .into_values()
        .filter(|w| w.label().starts_with("pin-") && w.is_visible().unwrap_or(false))
        .collect();
    for pin in &pins {
        let _ = pin.hide();
    }
    let result = match window.hide() {
        Ok(()) => tauri::async_runtime::spawn_blocking(move || {
            // Let the desktop compositor finish hiding the editor and all reference windows.
            std::thread::sleep(Duration::from_millis(180));
            capture::capture(&mode)
        })
        .await
        .unwrap_or_else(|_| Err("系统截图意外中断".into())),
        Err(e) => Err(format!("无法隐藏编辑器（{e}）")),
    };
    for pin in &pins {
        let _ = pin.show();
    }
    if minimized && matches!(result, Ok(None)) {
        let _ = window.show();
        let _ = window.minimize();
    } else {
        present(&window);
    }
    state.capturing.store(false, Ordering::Release);
    result.map(|png| Response::new(png.unwrap_or_default()))
}

#[tauri::command]
async fn output(
    window: WebviewWindow,
    action: String,
    data: String,
    name: String,
) -> Result<bool, String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let snap = Snapshot::parse(&data)?;
        match action.as_str() {
            "copy" => snap.copy().map(|_| true),
            "save" => snap.save(&name),
            "pin" => pin_snapshot(window.app_handle(), snap).map(|_| true),
            _ => Err("未知图片操作".into()),
        }
    })
    .await
    .map_err(|_| "图片处理意外中断")?
}

fn pin_size(width: u32, height: u32) -> (f64, f64) {
    let (w, h) = (width as f64, height as f64);
    let scale = (620.0 / w).min(460.0 / h).min(1.0);
    ((w * scale).max(120.0), (h * scale).max(80.0))
}

fn pin_snapshot(app: &AppHandle, snap: Snapshot) -> Result<(), String> {
    let state = app.state::<Session>();
    let id = state.serial.fetch_add(1, Ordering::Relaxed) + 1;
    let label = format!("pin-{id}");
    let (width, height) = pin_size(snap.width, snap.height);
    state
        .pending_pins
        .lock()
        .unwrap()
        .insert(label.clone(), snap.png);
    let result = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("pin.html".into()))
        .title(format!("贴图 {id} · 1516截图"))
        .inner_size(width, height)
        .min_inner_size(120., 80.)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .decorations(false)
        .resizable(true)
        .disable_drag_drop_handler()
        .center()
        .build();
    if let Err(e) = result {
        state.pending_pins.lock().unwrap().remove(&label);
        return Err(format!("无法创建置顶贴图（{e}）"));
    }
    Ok(())
}

#[tauri::command]
fn pin_image(window: WebviewWindow, state: State<'_, Session>) -> Result<Response, String> {
    state
        .pending_pins
        .lock()
        .unwrap()
        .remove(window.label())
        .map(Response::new)
        .ok_or_else(|| "贴图已失效，请重新置顶".into())
}

#[tauri::command]
fn set_unsaved(
    window: WebviewWindow,
    state: State<'_, Session>,
    value: bool,
) -> Result<(), String> {
    main_only(&window)?;
    state.unsaved.store(value, Ordering::Release);
    Ok(())
}

#[tauri::command]
fn quit(window: WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    window.app_handle().exit(0);
    Ok(())
}

struct Unavailable(Vec<&'static str>);
#[tauri::command]
fn shortcuts(state: State<'_, Unavailable>) -> Vec<&'static str> {
    state.0.clone()
}

fn register_shortcuts(app: &AppHandle) {
    let primary = if cfg!(target_os = "macos") {
        Modifiers::SUPER
    } else {
        Modifiers::CONTROL
    };
    let mut unavailable = Vec::new();
    for (mode, key) in [("region", Code::Digit1), ("window", Code::Digit2)] {
        let shortcut = Shortcut::new(Some(primary | Modifiers::SHIFT), key);
        if app
            .global_shortcut()
            .on_shortcut(shortcut, move |app, _, event| {
                if event.state() == ShortcutState::Pressed {
                    let _ = app.emit_to("main", "capture-request", mode);
                }
            })
            .is_err()
        {
            unavailable.push(mode);
        }
    }
    app.manage(Unavailable(unavailable));
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                present(&window);
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(Session::default())
        .setup(|app| {
            register_shortcuts(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            take_screenshot,
            output,
            pin_image,
            shortcuts,
            set_unsaved,
            quit
        ])
        .on_window_event(|window, event| {
            let state = window.state::<Session>();
            match event {
                WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                    api.prevent_close();
                    if state.capturing.load(Ordering::Acquire) {
                        return;
                    }
                    if state.unsaved.load(Ordering::Acquire) {
                        let _ = window.emit_to("main", "confirm-quit", ());
                    } else {
                        window.app_handle().exit(0);
                    }
                }
                WindowEvent::Destroyed => {
                    state.pending_pins.lock().unwrap().remove(window.label());
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("1516截图启动失败")
        .run(|app, event| {
            // A system Quit (e.g. Cmd+Q) can skip the window's close event.
            // An explicit exit from the confirmation dialog carries a code.
            if let tauri::RunEvent::ExitRequested {
                api, code: None, ..
            } = event
            {
                let state = app.state::<Session>();
                if state.capturing.load(Ordering::Acquire) {
                    api.prevent_exit();
                } else if state.unsaved.load(Ordering::Acquire) {
                    api.prevent_exit();
                    if let Some(main) = app.get_webview_window("main") {
                        present(&main);
                        let _ = main.emit_to("main", "confirm-quit", ());
                    }
                }
            }
        });
}

#[cfg(test)]
mod tests {
    #[test]
    fn pins_fit_large_documents_and_tiny_snippets() {
        assert_eq!(super::pin_size(2480, 1240), (620., 310.));
        assert_eq!(super::pin_size(300, 920), (150., 460.));
        assert_eq!(super::pin_size(48, 22), (120., 80.));
    }
}
