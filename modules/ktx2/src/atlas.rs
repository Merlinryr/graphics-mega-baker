//! Folder of images → KTX2 atlas pages (shelf packed, padded, extruded) or one KTX2 array texture, plus atlas.json.
use std::{fs, path::Path};

use anyhow::{Result, bail};
use baker_core::{Bake, Ctx};
use image::{DynamicImage, RgbaImage, imageops::FilterType};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    batch::{rel, walk},
    encode::{self, Codec, Kind, Params},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
/// `pages`: packed, overflow spills into more pages. `array`: one layer per image, all resized to the largest.
pub enum Layout {
    Pages,
    Array,
}

pub struct Atlas;

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct Options {
    pub layout: Layout,
    /// Page side in pixels.
    #[schemars(range(min = 64, max = 16384))]
    pub max_size: u32,
    /// Pixels around each image.
    #[schemars(range(max = 64))]
    pub padding: u32,
    /// Fill the padding with the image's edge pixels so filtering and mips never see a neighbor.
    pub extrude: bool,
    /// Mip levels kept; slots are aligned to 4·2^(levels-1) so no level mixes two images.
    #[schemars(range(min = 1, max = 8))]
    pub mip_levels: u32,
    pub codec: Codec,
    /// 0 fastest/smallest to 4 best.
    #[schemars(range(max = 4))]
    pub quality: u32,
    /// `auto` picks from the first image's name.
    pub kind: Kind,
}

impl Default for Options {
    fn default() -> Self {
        Self { layout: Layout::Pages, max_size: 2048, padding: 4, extrude: true, mip_levels: 3, codec: Codec::Etc1s, quality: 2, kind: Kind::Auto }
    }
}

/// Copies `img` at (x, y) and extrudes its edges `pad` pixels outward.
pub(crate) fn blit(page: &mut RgbaImage, img: &RgbaImage, x: u32, y: u32, pad: u32) {
    let (w, h) = img.dimensions();
    let (pw, ph) = page.dimensions();
    for dy in -(pad as i64)..(h + pad) as i64 {
        for dx in -(pad as i64)..(w + pad) as i64 {
            let (px, py) = (x as i64 + dx, y as i64 + dy);
            if px < 0 || py < 0 || px >= pw as i64 || py >= ph as i64 {
                continue;
            }
            let s = img.get_pixel(dx.clamp(0, w as i64 - 1) as u32, dy.clamp(0, h as i64 - 1) as u32);
            page.put_pixel(px as u32, py as u32, *s);
        }
    }
}

/// 2×2 box mips: a texel at level n averages one aligned 2^n square, so aligned slots never mix.
pub(crate) fn box_mips(page: RgbaImage, levels: u32) -> Vec<RgbaImage> {
    let mut out = vec![page];
    while out.len() < levels as usize {
        let l = out.last().unwrap();
        let (w, h) = (l.width() / 2, l.height() / 2);
        if w == 0 || h == 0 {
            break;
        }
        out.push(RgbaImage::from_fn(w, h, |x, y| {
            let mut s = [0u32; 4];
            for (ox, oy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                let p = l.get_pixel(2 * x + ox, 2 * y + oy);
                (0..4).for_each(|c| s[c] += p[c] as u32);
            }
            image::Rgba(s.map(|v| ((v + 2) / 4) as u8))
        }));
    }
    out
}

/// Packs the images into page images; returns them with the rects. Pure, so the bleed test can check it.
pub(crate) fn pages(imgs: &[RgbaImage], o: &Options) -> Result<(Vec<RgbaImage>, atlas::Packing)> {
    let align = 4 << (o.mip_levels.clamp(1, 8) - 1);
    let sizes: Vec<_> = imgs.iter().map(|i| i.dimensions()).collect();
    let pack = atlas::pack(&sizes, o.max_size, o.padding, align, u32::MAX).map_err(anyhow::Error::msg)?;
    let mut pages: Vec<RgbaImage> = pack.pages.iter().map(|p| RgbaImage::new(p.w, p.h)).collect();
    for (img, r) in imgs.iter().zip(&pack.rects) {
        blit(&mut pages[r.page as usize], img, r.x, r.y, if o.extrude { o.padding } else { 0 });
    }
    Ok((pages, pack))
}

impl Bake for Atlas {
    type Options = Options;
    const ID: &'static str = "atlas";
    const INPUTS: &'static [&'static str] = &["folder", "gltf", "glb"];
    const OUTPUTS: &'static [&'static str] = &["atlas_<page>.ktx2 or atlas.ktx2 (array)", "atlas.json", "<name>.glb (from glTF)"];

    fn bake(&self, input: &Path, o: &Options, out: &Path, ctx: &Ctx) -> Result<Value> {
        if matches!(crate::ext(input).as_str(), "gltf" | "glb") {
            return crate::gltf_atlas::run(input, o, out, ctx);
        }
        if !input.is_dir() {
            bail!("the atlas input is a folder of images or a glTF");
        }
        let mut files = vec![];
        walk(input, &mut files)?;
        files.sort();
        if files.is_empty() {
            bail!("no images in the folder");
        }
        let names: Vec<String> = files.iter().map(|f| rel(input, f)).collect();
        let imgs = files.iter().map(|f| Ok(image::open(f)?.to_rgba8())).collect::<Result<Vec<_>>>()?;
        ctx.step(0.1)?;
        let p = Params { codec: o.codec, quality: o.quality, kind: o.kind.resolve(&names[0]), rdo: 0.0 };
        let (pages_meta, entries) = match o.layout {
            Layout::Pages => {
                let (pages, pack) = pages(&imgs, o)?;
                let mut meta = vec![];
                for (i, page) in pages.into_iter().enumerate() {
                    ctx.step(0.1 + 0.9 * i as f32 / pack.pages.len() as f32)?;
                    let (w, h) = page.dimensions();
                    let levels: Vec<Vec<DynamicImage>> = box_mips(page, o.mip_levels).into_iter().map(|l| vec![l.into()]).collect();
                    let file = format!("atlas_{i}.ktx2");
                    let bytes = encode::encode(&levels, &p)?;
                    fs::write(out.join(&file), &bytes)?;
                    meta.push(json!({ "file": file, "width": w, "height": h, "levels": levels.len(), "bytes": bytes.len() }));
                }
                let entries: Vec<Value> = names
                    .iter()
                    .zip(&pack.rects)
                    .map(|(n, r)| {
                        let pg = pack.pages[r.page as usize];
                        let (pw, ph) = (pg.w as f64, pg.h as f64);
                        json!({ "name": n, "page": r.page, "x": r.x, "y": r.y, "w": r.w, "h": r.h,
                                "uv": [r.x as f64 / pw, r.y as f64 / ph, (r.x + r.w) as f64 / pw, (r.y + r.h) as f64 / ph] })
                    })
                    .collect();
                (meta, entries)
            }
            Layout::Array => {
                let w = imgs.iter().map(|i| i.width()).max().unwrap().div_ceil(4) * 4;
                let h = imgs.iter().map(|i| i.height()).max().unwrap().div_ceil(4) * 4;
                let layers: Vec<Vec<DynamicImage>> = imgs
                    .into_iter()
                    .map(|i| encode::mip_chain(DynamicImage::ImageRgba8(i).resize_exact(w, h, FilterType::Lanczos3)).into_iter().take(o.mip_levels as usize).collect())
                    .collect();
                // level-major for the encoder
                let levels: Vec<Vec<DynamicImage>> = (0..layers[0].len()).map(|l| layers.iter().map(|ls| ls[l].clone()).collect()).collect();
                let bytes = encode::encode(&levels, &p)?;
                fs::write(out.join("atlas.ktx2"), &bytes)?;
                let entries = names.iter().enumerate().map(|(i, n)| json!({ "name": n, "layer": i, "w": w, "h": h, "uv": [0, 0, 1, 1] })).collect();
                (vec![json!({ "file": "atlas.ktx2", "width": w, "height": h, "layers": names.len(), "levels": levels.len(), "bytes": bytes.len() })], entries)
            }
        };
        let meta = json!({ "layout": o.layout, "uv_origin": "top-left", "kind": p.kind, "pages": pages_meta, "images": entries });
        fs::write(out.join("atlas.json"), serde_json::to_vec_pretty(&meta)?)?;
        ctx.step(1.0)?;
        Ok(meta)
    }
}
