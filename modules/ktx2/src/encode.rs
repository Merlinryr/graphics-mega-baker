//! Images in, KTX2 (Basis Universal) bytes out, and back.
use anyhow::{Result, anyhow, bail};
use image::{DynamicImage, RgbaImage, imageops::FilterType};
use ktx::{
    Texture2, TranscodeFmt, VkFormat,
    encode_params::*,
    texture::{KtxTexture, TextureCreateInfo, TextureCreateStorage},
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
/// `etc1s`: small files, lower quality (Basis-LZ). `uastc`: high quality, larger files.
pub enum Codec {
    Etc1s,
    Uastc,
}

/// How texel values are meant (color space, normal-map tuning). `auto` reads the file name:
/// `_n`/`_normal` normal, `_orm`/`_ao`/`_rough`/`_metal`/`_height`/`_mask` linear, else color.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Auto,
    Color,
    Linear,
    Normal,
}

impl Kind {
    pub fn resolve(self, name: &str) -> Kind {
        if self != Kind::Auto {
            return self;
        }
        let stem = name.rsplit_once('.').map_or(name, |s| s.0).to_ascii_lowercase();
        let ends = |s: &[&str]| s.iter().any(|x| stem.ends_with(x));
        if ends(&["_n", "_normal"]) {
            Kind::Normal
        } else if ends(&["_orm", "_ao", "_rough", "_metal", "_height", "_mask"]) {
            Kind::Linear
        } else {
            Kind::Color
        }
    }
}

pub struct Params {
    pub codec: Codec,
    /// 0 (fastest, smallest) to 4 (best).
    pub quality: u32,
    /// Resolved: never `Auto`.
    pub kind: Kind,
    /// UASTC rate-distortion λ, 0 off: higher trades quality for a smaller file after zstd.
    pub rdo: f32,
}

/// 8-bit texels; float (EXR/HDR, linear) sources get the sRGB curve when stored as color, and are clamped to 0..1.
pub(crate) fn to_8bit(img: &DynamicImage, srgb: bool) -> RgbaImage {
    if !srgb || !matches!(img, DynamicImage::ImageRgb32F(_) | DynamicImage::ImageRgba32F(_)) {
        return img.to_rgba8();
    }
    let enc = |c: f32| {
        let c = c.clamp(0.0, 1.0);
        let s = if c <= 0.0031308 { c * 12.92 } else { 1.055 * c.powf(1.0 / 2.4) - 0.055 };
        (s * 255.0).round() as u8
    };
    let f = img.to_rgba32f();
    RgbaImage::from_fn(f.width(), f.height(), |x, y| {
        let p = f.get_pixel(x, y).0;
        image::Rgba([enc(p[0]), enc(p[1]), enc(p[2]), (p[3].clamp(0.0, 1.0) * 255.0).round() as u8])
    })
}

fn k(e: ktx::ErrorCode) -> anyhow::Error {
    anyhow!("ktx: {}", ktx::ktx_error_string(e))
}

/// Full mip chain down to 1×1, triangle filtered.
pub fn mip_chain(img: DynamicImage) -> Vec<DynamicImage> {
    let mut out = vec![img];
    while let Some(l) = out.last().filter(|l| l.width() > 1 || l.height() > 1) {
        let next = l.resize_exact((l.width() / 2).max(1), (l.height() / 2).max(1), FilterType::Triangle);
        out.push(next);
    }
    out
}

/// `levels[level][layer]`; every layer of a level has the same size.
pub fn encode(levels: &[Vec<DynamicImage>], p: &Params) -> Result<Vec<u8>> {
    let base = levels.first().and_then(|l| l.first()).ok_or_else(|| anyhow!("no image"))?;
    let layers = levels[0].len() as u32;
    // shortcut: EXR/HDR sources are clamped to LDR; UASTC HDR output from ktx-rs fails `ktx validate` 4.4 (DFD), revisit on a fix.
    let srgb = p.kind == Kind::Color;
    // Opaque sources store no alpha channel (smaller ETC1S/UASTC, no wasted sample).
    let alpha = levels.iter().flatten().any(|i| i.color().has_alpha());
    let mut t = Texture2::create(
        &TextureCreateInfo {
            vk_format: match (alpha, srgb) {
                (true, true) => VkFormat::R8G8B8A8_SRGB,
                (true, false) => VkFormat::R8G8B8A8_UNORM,
                (false, true) => VkFormat::R8G8B8_SRGB,
                (false, false) => VkFormat::R8G8B8_UNORM,
            },
            base_width: base.width(),
            base_height: base.height(),
            base_depth: 1,
            num_dimensions: 2,
            num_levels: levels.len() as u32,
            num_layers: layers,
            num_faces: 1,
            is_array: layers > 1,
            ..Default::default()
        },
        TextureCreateStorage::AllocStorage,
    )
    .map_err(k)?;
    if !srgb {
        // Linear data has no primaries (what KHR_texture_basisu requires).
        t.set_primaries(ktx::dfd::khr_df::KHR_DF_PRIMARIES_UNSPECIFIED).map_err(k)?;
    }
    for (l, level) in levels.iter().enumerate() {
        for (i, img) in level.iter().enumerate() {
            let px = to_8bit(img, srgb);
            let px = if alpha { px.into_raw() } else { DynamicImage::ImageRgba8(px).to_rgb8().into_raw() };
            t.set_image_from_memory(l as u32, i as u32, 0, &px).map_err(k)?;
        }
    }
    let q = p.quality.min(4);
    // Batches already run one file per core.
    let threads = match rayon::current_thread_index() {
        Some(_) => 1,
        None => std::thread::available_parallelism().map_or(1, |n| n.get() as u32),
    };
    t.compress_basis_ex(&BasisParams {
        struct_size: KTX_BASIS_PARAMS_SIZE,
        codec: match p.codec {
            Codec::Etc1s => KTX_BASIS_CODEC_ETC1S,
            Codec::Uastc => KTX_BASIS_CODEC_UASTC_LDR_4X4,
        },
        thread_count: threads,
        quality_level: [32, 64, 128, 192, 255][q as usize],
        etc1s_compression_level: KTX_ETC1S_DEFAULT_COMPRESSION_LEVEL - 1,
        uastc_flags: q,
        uastc_rdo: p.codec == Codec::Uastc && p.rdo > 0.0,
        uastc_rdo_quality_scalar: p.rdo,
        normal_map: p.kind == Kind::Normal && p.codec == Codec::Etc1s,
        ..Default::default()
    })
    .map_err(k)?;
    // UASTC is not supercompressed by Basis; Zstd is what KTX2Loader and KHR_texture_basisu expect.
    if p.codec == Codec::Uastc {
        t.deflate_zstd(18).map_err(k)?;
    }
    t.write_to_memory().map_err(k)
}

/// Level 0 of one layer as RGBA8 (Basis textures are transcoded).
pub fn decode(bytes: &[u8], layer: u32) -> Result<RgbaImage> {
    let mut t = Texture2::create_from_memory(bytes, ktx::KTX_TEXTURE_CREATE_LOAD_IMAGE_DATA_BIT).map_err(k)?;
    if t.needs_transcoding() {
        t.transcode_basis(TranscodeFmt::RGBA32, 0).map_err(k)?;
    }
    if !matches!(t.vk_format, VkFormat::R8G8B8A8_SRGB | VkFormat::R8G8B8A8_UNORM) {
        bail!("only Basis or RGBA8 KTX2 can be decoded");
    }
    let (w, h) = (t.base_width, t.base_height);
    let off = t.get_image_offset(0, layer, 0).map_err(k)?;
    let data = t.get_data().ok_or_else(|| anyhow!("ktx: no image data"))?;
    let px = data.get(off..off + (w * h * 4) as usize).ok_or_else(|| anyhow!("ktx: truncated level"))?;
    RgbaImage::from_raw(w, h, px.to_vec()).ok_or_else(|| anyhow!("ktx: bad level size"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn validate(bytes: &[u8], name: &str) {
        let p = std::env::temp_dir().join(format!("baker-ktx2-{name}-{}.ktx2", std::process::id()));
        std::fs::write(&p, bytes).unwrap();
        // V1: only when KTX-Software is installed.
        if let Ok(o) = Command::new("ktx").arg("validate").arg(&p).output() {
            assert!(o.status.success(), "{name}: {}", String::from_utf8_lossy(&o.stdout));
        }
    }

    fn checker(w: u32, h: u32) -> DynamicImage {
        DynamicImage::ImageRgba8(RgbaImage::from_fn(w, h, |x, y| {
            let c = if (x / 4 + y / 4) % 2 == 0 { 255 } else { 0 };
            image::Rgba([c, 255 - c, 128, 255])
        }))
    }

    #[test]
    fn float_color_gets_srgb_curve() {
        let f = DynamicImage::ImageRgb32F(image::Rgb32FImage::from_pixel(1, 1, image::Rgb([0.214, 0.214, 2.0])));
        let p = to_8bit(&f, true).get_pixel(0, 0).0;
        assert!((p[0] as i32 - 128).abs() <= 1 && p[2] == 255, "{p:?}");
        assert_eq!(to_8bit(&f, false).get_pixel(0, 0).0[0], 55);
    }

    #[test]
    fn codecs_layers_mips_validate_and_roundtrip() {
        for (codec, kind) in [(Codec::Etc1s, Kind::Color), (Codec::Uastc, Kind::Normal), (Codec::Etc1s, Kind::Linear)] {
            let p = Params { codec, quality: 1, kind, rdo: 0.0 };
            let mips = mip_chain(if kind == Kind::Linear { DynamicImage::ImageRgb8(checker(16, 8).to_rgb8()) } else { checker(16, 8) });
            let levels: Vec<Vec<_>> = mips.iter().map(|m| vec![m.clone(), m.clone()]).collect();
            let a = encode(&levels, &p).map_err(|e| format!("{codec:?}: {e}")).unwrap();
            assert_eq!(a, encode(&levels, &p).unwrap(), "{codec:?} is not deterministic");
            validate(&a, &format!("{codec:?}"));
            let back = decode(&a, 1).unwrap();
            assert_eq!(back.dimensions(), (16, 8));
            let err: u64 = back.pixels().zip(checker(16, 8).to_rgba8().pixels()).map(|(a, b)| a[0].abs_diff(b[0]) as u64).sum();
            assert!(err / 128 < 40, "{codec:?} mean error {}", err / 128);
        }
    }
}
