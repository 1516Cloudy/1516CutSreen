//! Only the composited PNG may cross the output boundary. No file path comes from the webview.
use arboard::{Clipboard, ImageData};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    borrow::Cow,
    io::{Cursor, Write},
    path::Path,
};

pub struct Snapshot {
    pub png: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

impl Snapshot {
    pub fn parse(data: &str) -> Result<Self, String> {
        let payload = data
            .strip_prefix("data:image/png;base64,")
            .ok_or("需要 PNG 图片")?;
        if payload.len() > 160 * 1024 * 1024 {
            return Err("图片过大，请缩小截图范围".into());
        }
        let png = STANDARD.decode(payload).map_err(|_| "图片编码不完整")?;
        let (width, height) = {
            let reader = png::Decoder::new(Cursor::new(&png))
                .read_info()
                .map_err(|_| "无法读取 PNG 图片")?;
            reader.info().size()
        };
        if width.saturating_mul(height) > crate::capture::MAX_PIXELS
            || !png.ends_with(b"IEND\xaeB`\x82")
        {
            return Err("图片过大或不完整，请缩小截图范围".into());
        }
        Ok(Self { png, width, height })
    }

    fn pixels(&self) -> Result<ImageData<'static>, String> {
        let mut decoder = png::Decoder::new(Cursor::new(&self.png));
        decoder.set_transformations(png::Transformations::ALPHA | png::Transformations::STRIP_16);
        let mut reader = decoder.read_info().map_err(|_| "无法读取图片")?;
        let mut pixels = vec![0; reader.output_buffer_size().ok_or("图片过大")?];
        let frame = reader.next_frame(&mut pixels).map_err(|_| "无法解码图片")?;
        if frame.color_type != png::ColorType::Rgba
            || frame.width != self.width
            || frame.height != self.height
        {
            return Err("复制需要完整的彩色截图".into());
        }
        Ok(ImageData {
            width: self.width as usize,
            height: self.height as usize,
            bytes: Cow::Owned(pixels),
        })
    }

    pub fn copy(&self) -> Result<(), String> {
        let image = self.pixels()?;
        Clipboard::new()
            .and_then(|mut clipboard| clipboard.set_image(image))
            .map_err(|e| format!("无法复制图片，请稍后重试（{e}）"))
    }

    pub fn save(&self, name: &str) -> Result<bool, String> {
        let Some(mut path) = rfd::FileDialog::new()
            .set_title("保存标注后的截图")
            .set_file_name(default_name(name))
            .add_filter("PNG 图片", &["png"])
            .save_file()
        else {
            return Ok(false);
        };
        let add_suffix = !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("png"));
        if add_suffix {
            path.as_mut_os_string().push(".png");
        }
        self.write(&path, add_suffix)
            .map_err(|e| format!("未能保存图片，请检查文件名和写入权限（{e}）"))?;
        Ok(true)
    }

    fn write(&self, path: &Path, require_new: bool) -> std::io::Result<()> {
        let mut temp = tempfile::NamedTempFile::new_in(
            path.parent().ok_or(std::io::ErrorKind::InvalidInput)?,
        )?;
        temp.write_all(&self.png)?;
        temp.as_file().sync_all()?;
        // A normalized name wasn't presented to the user for confirmation in the dialog.
        if require_new {
            temp.persist_noclobber(path)?;
        } else {
            temp.persist(path)?;
        }
        Ok(())
    }
}

fn default_name(name: &str) -> String {
    let name: String = name
        .chars()
        .filter(|c| !c.is_control() && !"\\/:*?\"<>|".contains(*c))
        .take(64)
        .collect();
    let name = name.trim_matches(['.', ' ']);
    format!("{}.png", if name.is_empty() { "1516截图" } else { name })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Snapshot {
        let mut data = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut data, 2, 1);
            encoder.set_color(png::ColorType::Rgba);
            encoder
                .write_header()
                .unwrap()
                .write_image_data(&[23, 27, 36, 255, 255, 0, 0, 120])
                .unwrap();
        }
        Snapshot::parse(&format!("data:image/png;base64,{}", STANDARD.encode(data))).unwrap()
    }
    #[test]
    fn clipboard_pixels_roundtrip_with_alpha() {
        let snap = sample();
        let image = snap.pixels().unwrap();
        assert_eq!((image.width, image.height), (2, 1));
        assert_eq!(&*image.bytes, &[23, 27, 36, 255, 255, 0, 0, 120]);
    }
    #[test]
    fn export_never_overwrites_an_unconfirmed_filename() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("图.png");
        std::fs::write(&path, b"old").unwrap();
        let snap = sample();
        assert!(snap.write(&path, true).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"old");
        snap.write(&path, false).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), snap.png);
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);
    }
    #[test]
    fn rejects_bad_input_and_path_separators() {
        for data in [
            "data:,",
            "data:image/png;base64,!!",
            "data:image/png;base64,YWJj",
        ] {
            assert!(Snapshot::parse(data).is_err());
        }
        assert_eq!(default_name("../报:表/图?"), "报表图.png");
        assert_eq!(default_name("/.."), "1516截图.png");
    }
}
