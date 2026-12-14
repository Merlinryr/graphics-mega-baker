//! KTX2 (Basis Universal): convert an image, a folder (batch) or a glTF's textures; decode KTX2 back to PNG.
//! The `Atlas` module packs a folder of images into atlas pages or an array texture, or atlases a glTF's materials.
mod atlas;
mod batch;
pub mod encode;
mod gltf;
mod gltf_atlas;

use std::{fs, path::Path};

use anyhow::{Context, Result, bail};
use baker_core::{Bake, Ctx};
use encode::{Codec, Kind, Params};
use image::{DynamicImage, GenericImageView, imageops::FilterType};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub use atlas::Atlas;

pub const IMAGES: &[&str] = &["png", "jpg", "jpeg", "exr", "hdr"];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
/// `multiple_of_4` is block-compression safe.
pub enum Resize {
    Keep,
    MultipleOf4,
    PowerOfTwo,
}

pub struct Ktx2;

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct Options {
    pub codec: Codec,
    /// 0 fastest/smallest to 4 best.
    #[schemars(range(max = 4))]
    pub quality: u32,
    /// Generate the mip chain; keep on for 3D textures, off only for UI/2D sprites drawn at 1:1.
    pub mipmaps: bool,
    /// Color space and normal-map tuning; glTF textures always use their material slot.
    pub kind: Kind,
    /// Longest side in pixels, 0 to keep.
    #[schemars(range(max = 16384))]
    pub max_size: u32,
    pub resize: Resize,
    /// Red source: empty keeps the input's, `file.png:g` takes a channel of a file next to the input, `0`/`1` a constant.
    pub channel_r: String,
    /// Green source: empty keeps the input's, `file.png:g` takes a channel of a file next to the input, `0`/`1` a constant.
    pub channel_g: String,
    /// Blue source: empty keeps the input's, `file.png:b` takes a channel of a file next to the input, `0`/`1` a constant.
    pub channel_b: String,
    /// Alpha source: empty keeps the input's, `file.png:r` takes a channel of a file next to the input, `0`/`1` a constant.
    pub channel_a: String,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            codec: Codec::Etc1s,
            quality: 2,
            mipmaps: true,
            kind: Kind::Auto,
            max_size: 0,
            resize: Resize::MultipleOf4,
            channel_r: String::new(),
            channel_g: String::new(),
            channel_b: String::new(),
            channel_a: String::new(),
        }
    }
}

impl Options {
    fn channels(&self) -> [&str; 4] {
        [&self.channel_r, &self.channel_g, &self.channel_b, &self.channel_a]
    }
}

fn ext(p: &Path) -> String {
    p.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase()
}

fn nearest_pot(v: u32) -> u32 {
    let hi = v.next_power_of_two();
    if hi - v <= v - hi / 2 { hi } else { hi / 2 }
}

/// Fit the longest side in `max` (0 = no limit), then round each side as `mode` asks.
pub fn target_size(w: u32, h: u32, max: u32, mode: Resize) -> (u32, u32) {
    let s = if max > 0 && w.max(h) > max { max as f64 / w.max(h) as f64 } else { 1.0 };
    let fit = |v: u32| ((v as f64 * s).round() as u32).max(1);
    let round = |v: u32| match mode {
        Resize::Keep => v,
        Resize::MultipleOf4 => v.div_ceil(4) * 4,
        Resize::PowerOfTwo => {
            let p = nearest_pot(v);
            if max > 0 && p > max { p / 2 } else { p }
        }
    };
    (round(fit(w)), round(fit(h)))
}

/// Builds RGBA from per-channel sources (see `Options::channel_r`); files resolve against `dir`.
fn pack_channels(base: DynamicImage, dir: &Path, specs: [&str; 4]) -> Result<DynamicImage> {
    if specs.iter().all(|s| s.is_empty()) {
        return Ok(base);
    }
    let (w, h) = base.dimensions();
    let opaque = !base.color().has_alpha() && specs[3].is_empty();
    let mut out = base.to_rgba8();
    for (c, spec) in specs.iter().enumerate().filter(|(_, s)| !s.is_empty()) {
        let fill = |out: &mut image::RgbaImage, src: &dyn Fn(u32, u32) -> u8| {
            for (x, y, p) in out.enumerate_pixels_mut() {
                p[c] = src(x, y);
            }
        };
        match *spec {
            "0" => fill(&mut out, &|_, _| 0),
            "1" => fill(&mut out, &|_, _| 255),
            _ => {
                let (file, ch) = spec.rsplit_once(':').filter(|(_, c)| c.len() == 1).unwrap_or((spec, "r"));
                let ch = "rgba".find(ch).with_context(|| format!("channel '{ch}' is not r, g, b or a"))?;
                let src = image::open(dir.join(file)).with_context(|| format!("cannot open channel source {file}"))?;
                let src = src.resize_exact(w, h, FilterType::Triangle).to_rgba8();
                fill(&mut out, &|x, y| src.get_pixel(x, y)[ch]);
            }
        }
    }
    let out = DynamicImage::ImageRgba8(out);
    Ok(if opaque { DynamicImage::ImageRgb8(out.to_rgb8()) } else { out })
}

/// Resize + mips + encode, shared by single files, batches and glTF textures.
pub(crate) fn convert(img: DynamicImage, o: &Options, kind: Kind, resize: Resize) -> Result<(Vec<u8>, (u32, u32), usize)> {
    let (w, h) = target_size(img.width(), img.height(), o.max_size, resize);
    let img = if (w, h) == img.dimensions() { img } else { img.resize_exact(w, h, FilterType::Lanczos3) };
    let levels = if o.mipmaps { encode::mip_chain(img) } else { vec![img] };
    let n = levels.len();
    let bytes = encode::encode(&levels.into_iter().map(|l| vec![l]).collect::<Vec<_>>(), &Params { codec: o.codec, quality: o.quality, kind })?;
    Ok((bytes, (w, h), n))
}

pub(crate) fn ratio(src: usize, out: usize) -> f64 {
    if out == 0 { 0.0 } else { (src as f64 / out as f64 * 100.0).round() / 100.0 }
}

impl Bake for Ktx2 {
    type Options = Options;
    const ID: &'static str = "ktx2";
    const INPUTS: &'static [&'static str] = &["png", "jpg", "jpeg", "exr", "hdr", "ktx2", "gltf", "glb", "folder"];
    const OUTPUTS: &'static [&'static str] = &["<name>.ktx2", "<name>.png (from .ktx2)", "<name>.glb (from glTF)", "<tree>/*.ktx2 (from a folder)"];

    fn bake(&self, input: &Path, o: &Options, out: &Path, ctx: &Ctx) -> Result<Value> {
        let name = input.file_name().unwrap_or_default().to_string_lossy();
        let stem = input.file_stem().unwrap_or_default().to_string_lossy();
        if input.is_dir() {
            return batch::run(input, o, out, ctx);
        }
        ctx.step(0.0)?;
        let data = match ext(input).as_str() {
            "gltf" | "glb" => return gltf::run(input, o, out, ctx),
            "ktx2" => {
                let src = fs::read(input)?;
                let img = encode::decode(&src, 0)?;
                let file = format!("{stem}.png");
                img.save(out.join(&file))?;
                json!({ "mode": "decode", "file": file, "width": img.width(), "height": img.height() })
            }
            e if IMAGES.contains(&e) => {
                let src = fs::metadata(input)?.len() as usize;
                let img = image::open(input).with_context(|| format!("cannot decode {name}"))?;
                let img = pack_channels(img, input.parent().unwrap_or(Path::new(".")), o.channels())?;
                let kind = o.kind.resolve(&name);
                let (bytes, (w, h), levels) = convert(img, o, kind, o.resize)?;
                let file = format!("{stem}.ktx2");
                fs::write(out.join(&file), &bytes)?;
                json!({ "mode": "single", "file": file, "kind": kind, "width": w, "height": h, "levels": levels,
                        "source_bytes": src, "bytes": bytes.len(), "ratio": ratio(src, bytes.len()) })
            }
            e => bail!("unsupported input '.{e}'"),
        };
        ctx.step(1.0)?;
        Ok(data)
    }
}

#[cfg(test)]
mod tests;
