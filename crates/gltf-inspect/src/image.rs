//! Image facts from headers only: no decoding.
use imagesize::ImageType;

const KTX2: &[u8] = b"\xABKTX 20\xBB\r\n\x1A\n";

pub const GPU_NOTE: &str = "PNG/JPEG/WebP: RGBA8 with a full mip chain. KTX2: each level's uncompressed size, else 16 B per 4x4 block (estimate).";

pub struct Info {
    pub mime: &'static str,
    pub width: u64,
    pub height: u64,
    pub gpu_bytes: u64,
}

fn mip_chain(mut w: u64, mut h: u64, mut level: impl FnMut(u64, u64, usize) -> u64) -> u64 {
    let (mut total, mut i) = (0u64, 0);
    loop {
        total = total.saturating_add(level(w, h, i));
        if w <= 1 && h <= 1 || i >= 32 {
            return total;
        }
        (w, h, i) = ((w / 2).max(1), (h / 2).max(1), i + 1);
    }
}

fn block(w: u64, h: u64) -> u64 {
    w.div_ceil(4)
        .saturating_mul(h.div_ceil(4))
        .saturating_mul(16)
}

pub fn info(b: &[u8]) -> Option<Info> {
    if b.starts_with(KTX2) {
        let le = |o: usize| {
            b.get(o..o + 8)
                .map(|x| u64::from_le_bytes(x.try_into().unwrap()))
        };
        let le32 = |o: usize| {
            b.get(o..o + 4)
                .map(|x| u32::from_le_bytes(x.try_into().unwrap()) as u64)
        };
        let (width, height, levels) = (le32(20)?, le32(24)?.max(1), le32(40)?);
        // levelCount 0 stores one level and asks the runtime to generate the rest.
        let gpu_bytes = mip_chain(width, height, |w, h, i| match (i as u64) < levels.max(1) {
            true => le(80 + i * 24 + 16)
                .filter(|&n| n > 0)
                .unwrap_or(block(w, h)),
            false if levels == 0 => block(w, h),
            false => 0,
        });
        return Some(Info {
            mime: "image/ktx2",
            width,
            height,
            gpu_bytes,
        });
    }
    let mime = match imagesize::image_type(b).ok()? {
        ImageType::Png => "image/png",
        ImageType::Jpeg => "image/jpeg",
        ImageType::Webp => "image/webp",
        ImageType::Heif(_) => "image/avif",
        _ => "application/octet-stream",
    };
    let size = imagesize::blob_size(b).ok()?;
    let (width, height) = (size.width as u64, size.height as u64);
    Some(Info {
        mime,
        width,
        height,
        gpu_bytes: mip_chain(width, height, |w, h, _| {
            w.saturating_mul(h).saturating_mul(4)
        }),
    })
}
