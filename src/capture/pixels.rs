//! Physical, top-down pixel coordinates relative to the Windows virtual desktop.

type Point = (i32, i32);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Crop {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Crop {
    pub fn between(a: Point, b: Point, size: Point) -> Option<Self> {
        let x = a.0.min(b.0).max(0);
        let y = a.1.min(b.1).max(0);
        let right = a.0.max(b.0).min(size.0);
        let bottom = a.1.max(b.1).min(size.1);
        (right > x && bottom > y).then(|| Self {
            x,
            y,
            w: right - x,
            h: bottom - y,
        })
    }

    pub fn contains(self, (x, y): Point) -> bool {
        (self.x..self.x + self.w).contains(&x) && (self.y..self.y + self.h).contains(&y)
    }

    /// GDI stores four bytes per pixel. The fourth is reserved and can be
    /// zero, so encode an opaque RGB image containing only the selection.
    pub fn encode(self, pixels: &[u8], stride: usize) -> Result<Vec<u8>, String> {
        if (self.w as u32).saturating_mul(self.h as u32) > super::MAX_PIXELS {
            return Err("图片过大，请缩小截图范围。".into());
        }
        let mut rgb = Vec::with_capacity(self.w as usize * self.h as usize * 3);
        for y in self.y..self.y + self.h {
            let start = y as usize * stride + self.x as usize * 4;
            let row = pixels
                .get(start..start + self.w as usize * 4)
                .ok_or("所选范围超出截图边界。")?;
            for px in row.chunks_exact(4) {
                rgb.extend_from_slice(&[px[2], px[1], px[0]]);
            }
        }
        let mut bytes = Vec::new();
        let mut encoder = png::Encoder::new(&mut bytes, self.w as u32, self.h as u32);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_compression(png::Compression::Fast);
        encoder
            .write_header()
            .and_then(|mut writer| {
                writer.write_image_data(&rgb)?;
                writer.finish()
            })
            .map_err(|e| format!("无法编码截图：{e}"))?;
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::Crop;

    #[test]
    fn clips_offscreen_windows_and_reverse_drags() {
        let bounds = (200, 150);
        let crop = Crop::between((50, 190), (-25, 3), bounds).unwrap();
        assert_eq!(
            crop,
            Crop {
                x: 0,
                y: 3,
                w: 50,
                h: 147
            }
        );
        assert!(crop.contains((0, 3)));
        assert!(!crop.contains((50, 3)));
        assert!(!crop.contains((49, 150)));
        assert_eq!(Crop::between((50, 2), (50, 60), bounds), None);
        assert_eq!(Crop::between((-15, -15), (-2, 0), bounds), None);
    }

    #[test]
    fn crops_bgrx_pixels_without_leaking_surrounding_pixels_or_reserved_bytes() {
        let pixels = [44, 44, 44, 44, 1, 2, 3, 0, 77, 77, 77, 77, 4, 5, 6, 99];
        let crop = Crop::between((1, 0), (2, 2), (2, 2)).unwrap();
        assert!(crop.encode(&pixels[..8], 8).is_err());
        let png = crop.encode(&pixels, 8).unwrap();
        let mut decoder = png::Decoder::new(std::io::Cursor::new(png))
            .read_info()
            .unwrap();
        let mut out = [0; 6];
        let header = decoder.next_frame(&mut out).unwrap();
        assert_eq!((header.width, header.height), (1, 2));
        assert_eq!(out, [3, 2, 1, 6, 5, 4]);
    }
}
