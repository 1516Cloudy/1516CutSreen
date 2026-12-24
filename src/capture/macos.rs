use super::Mode;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::process::{Command, Output};

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
}

pub(super) fn capture(mode: Mode) -> Result<Option<Vec<u8>>, String> {
    // These CoreGraphics probes take no pointers. Only request access in
    // response to a capture action, never on application startup.
    if !unsafe { CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() } {
        return Err("请在系统设置 → 隐私与安全性 → 屏幕与系统录音中允许「1516截图」录制屏幕，重新打开应用后再试。".into());
    }
    run(mode, Command::output)
}

fn run(
    mode: Mode,
    execute: impl FnOnce(&mut Command) -> std::io::Result<Output>,
) -> Result<Option<Vec<u8>>, String> {
    // The picker needs a non-existent destination. Restrict access to its
    // parent first. TempDir removes even partially written files on return.
    let dir = tempfile::Builder::new()
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir()
        .map_err(|e| format!("无法建立截图临时目录：{e}"))?;
    let path = dir.path().join("capture.png");
    let mut command = Command::new("/usr/sbin/screencapture");
    command.args(["-i", "-x", "-o", "-t", "png"]);
    command.arg(match mode {
        Mode::Region => "-s",
        Mode::Window => "-w",
    });
    let output = execute(command.arg(&path)).map_err(|e| format!("无法启动系统截图：{e}"))?;
    // Escape can return status 1 without diagnostics, or success without a file.
    if !path.exists() && output.stderr.is_empty() && matches!(output.status.code(), Some(0 | 1)) {
        return Ok(None);
    }
    if !output.status.success() {
        return Err("系统截图失败，请检查屏幕录制权限并重试。".into());
    }
    let bytes = fs::read(path).map_err(|e| format!("读取截图失败：{e}"))?;
    let reader = png::Decoder::new(std::io::Cursor::new(&bytes))
        .read_info()
        .map_err(|_| "无法读取系统截图。")?;
    let (width, height) = reader.info().size();
    if width.saturating_mul(height) > super::MAX_PIXELS {
        return Err("图片过大，请缩小截图范围。".into());
    }
    if !bytes.ends_with(b"IEND\xaeB`\x82") {
        return Err("系统没有生成完整的 PNG 截图，请重试。".into());
    }
    Ok(Some(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::process::ExitStatusExt;
    use std::path::PathBuf;
    use std::process::ExitStatus;

    fn result(code: i32, stderr: &[u8]) -> Output {
        Output {
            status: ExitStatus::from_raw(code << 8),
            stdout: Vec::new(),
            stderr: stderr.to_vec(),
        }
    }

    #[test]
    fn both_modes_use_private_ephemeral_files_and_avoid_clipboard_flag() {
        let mut sample = Vec::new();
        png::Encoder::new(&mut sample, 1, 1)
            .write_header()
            .unwrap()
            .write_image_data(&[51])
            .unwrap();
        for (mode, flag) in [(Mode::Region, "-s"), (Mode::Window, "-w")] {
            let mut path = PathBuf::new();
            let bytes = run(mode, |cmd| {
                assert_eq!(cmd.get_program(), "/usr/sbin/screencapture");
                assert!(cmd.get_args().any(|arg| arg == flag));
                assert!(!cmd.get_args().any(|arg| arg == "-c"));
                path = cmd.get_args().last().unwrap().into();
                let permissions = path.parent().unwrap().metadata()?.permissions();
                assert_eq!(permissions.mode() & 0o077, 0);
                fs::write(&path, &sample)?;
                Ok(result(0, b""))
            })
            .unwrap();
            assert_eq!(bytes.as_deref(), Some(sample.as_slice()));
            assert!(!path.parent().unwrap().exists());
        }
    }

    #[test]
    fn distinguishes_cancel_from_errors_and_truncated_output() {
        for code in [0, 1] {
            assert_eq!(run(Mode::Region, |_| Ok(result(code, b""))).unwrap(), None);
        }
        assert!(run(Mode::Window, |_| Ok(result(1, b"permission denied"))).is_err());
        assert!(run(Mode::Region, |cmd| {
            fs::write(cmd.get_args().last().unwrap(), b"\x89PNG\r\n\x1a\n")?;
            Ok(result(0, b""))
        })
        .is_err());
    }
}
