//! MSDF glyphs: bake a font's charset into a distance-field atlas + msdf-atlas-gen compatible JSON.
//! Distance fields come from fdsm (a Rust port of msdfgen); glyph boxes and JSON follow msdf-atlas-gen.
use std::{
    fs,
    path::Path,
    sync::atomic::{AtomicUsize, Ordering},
};

use anyhow::{Context, Result, bail};
use baker_core::{Bake, Ctx};
use fdsm::{
    bezier::scanline::FillRule,
    color::Color,
    correct_error::{ErrorCorrectionConfig, correct_error_msdf, correct_error_mtsdf},
    generate::{generate_msdf, generate_mtsdf, generate_sdf},
    render::{correct_sign_msdf, correct_sign_mtsdf, correct_sign_sdf},
    shape::{ColoredContour, ColoredSegment, Contour, Shape},
    transform::Transform,
};
use image::{GrayImage, ImageBuffer, Rgb, Rgba, RgbaImage, imageops};
use nalgebra::{Affine2, Similarity2, Vector2};
use rayon::prelude::*;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ttf_parser::{Face, GlyphId};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
/// `sdf` true distance, `psdf` pseudo-distance, `msdf` sharp corners (RGB), `mtsdf` MSDF + true SDF in alpha.
pub enum Mode {
    Sdf,
    Psdf,
    Msdf,
    Mtsdf,
}

pub struct Msdf;

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct Options {
    pub mode: Mode,
    /// Characters to bake; duplicates are ignored.
    pub charset: String,
    /// Atlas pixels per em.
    #[schemars(range(min = 4, max = 512))]
    pub glyph_size: f64,
    /// Width of the distance range in atlas pixels.
    #[schemars(range(min = 1, max = 64))]
    pub distance_range: f64,
    /// Longest atlas side in pixels.
    #[schemars(range(min = 64, max = 16384))]
    pub atlas_size: u32,
}

impl Default for Options {
    fn default() -> Self {
        Self { mode: Mode::Msdf, charset: (' '..='~').collect(), glyph_size: 32.0, distance_range: 4.0, atlas_size: 1024 }
    }
}

/// One glyph's placement, msdf-atlas-gen style: a pixel box around the em bounds padded by half the range.
struct Glyph {
    unicode: u32,
    id: GlyphId,
    advance: f64,
    /// Em-space translation and box size in pixels; `None` for glyphs with no outline.
    rect: Option<(f64, f64, u32, u32)>,
}

fn place(face: &Face, c: char, o: &Options) -> Option<Glyph> {
    let id = face.glyph_index(c)?;
    let em = face.units_per_em() as f64;
    let advance = face.glyph_hor_advance(id).unwrap_or(0) as f64 / em;
    let rect = face.glyph_bounding_box(id).filter(|b| b.width() > 0 && b.height() > 0).map(|b| {
        let pad = 0.5 * o.distance_range / o.glyph_size;
        let (l, bt) = (b.x_min as f64 / em - pad, b.y_min as f64 / em - pad);
        let (r, t) = (b.x_max as f64 / em + pad, b.y_max as f64 / em + pad);
        let (w, h) = (o.glyph_size * (r - l), o.glyph_size * (t - bt));
        let (bw, bh) = (w.ceil() as u32 + 1, h.ceil() as u32 + 1);
        (-l + 0.5 * (bw as f64 - w) / o.glyph_size, -bt + 0.5 * (bh as f64 - h) / o.glyph_size, bw, bh)
    });
    Some(Glyph { unicode: c as u32, id, advance, rect })
}

/// Renders one glyph box, upright (row 0 at the top), as RGBA: grey modes repeat the value in RGB, alpha is 1 unless MTSDF.
fn render(face: &Face, g: &Glyph, o: &Options) -> Result<RgbaImage> {
    let (tx, ty, w, h) = g.rect.unwrap();
    let mut shape = fdsm_ttf_parser::load_shape_from_face(face, g.id).context("glyph has no outline")?;
    let s = o.glyph_size;
    let em = face.units_per_em() as f64;
    shape.transform(&nalgebra::convert::<_, Affine2<f64>>(Similarity2::new(Vector2::new(tx * s, ty * s), 0.0, s / em)));
    let range = o.distance_range;
    let mut img = match o.mode {
        Mode::Sdf => {
            let prepared = shape.prepare();
            let mut sdf = GrayImage::new(w, h);
            generate_sdf(&prepared, range, &mut sdf);
            correct_sign_sdf(&mut sdf, &prepared, FillRule::Nonzero);
            RgbaImage::from_fn(w, h, |x, y| {
                let v = sdf.get_pixel(x, y)[0];
                Rgba([v, v, v, 255])
            })
        }
        Mode::Psdf => {
            let colored = white(shape);
            let prepared = colored.prepare();
            let mut f = ImageBuffer::<Rgb<f32>, _>::new(w, h);
            generate_msdf(&prepared, range, &mut f);
            correct_sign_msdf(&mut f, &prepared, FillRule::Nonzero);
            RgbaImage::from_fn(w, h, |x, y| {
                let v = to_u8(f.get_pixel(x, y)[0]);
                Rgba([v, v, v, 255])
            })
        }
        Mode::Msdf => {
            // msdf-atlas-gen defaults: simple coloring, 3 rad corner angle, seed 0
            let colored = Shape::edge_coloring_simple(shape, 3f64.sin(), 0);
            let prepared = colored.prepare();
            let mut f = ImageBuffer::<Rgb<f32>, _>::new(w, h);
            generate_msdf(&prepared, range, &mut f);
            correct_error_msdf(&mut f, &colored, &prepared, range, &ErrorCorrectionConfig::default());
            correct_sign_msdf(&mut f, &prepared, FillRule::Nonzero);
            RgbaImage::from_fn(w, h, |x, y| {
                let p = f.get_pixel(x, y);
                Rgba([to_u8(p[0]), to_u8(p[1]), to_u8(p[2]), 255])
            })
        }
        Mode::Mtsdf => {
            let colored = Shape::edge_coloring_simple(shape, 3f64.sin(), 0);
            let prepared = colored.prepare();
            let mut f = ImageBuffer::<Rgba<f32>, _>::new(w, h);
            generate_mtsdf(&prepared, range, &mut f);
            correct_error_mtsdf(&mut f, &colored, &prepared, range, &ErrorCorrectionConfig::default());
            correct_sign_mtsdf(&mut f, &prepared, FillRule::Nonzero);
            RgbaImage::from_fn(w, h, |x, y| Rgba(f.get_pixel(x, y).0.map(to_u8)))
        }
    };
    imageops::flip_vertical_in_place(&mut img);
    Ok(img)
}

fn to_u8(v: f32) -> u8 {
    (v.clamp(0.0, 1.0) * 255.0).round() as u8
}

/// Every edge in all three channels: the MSDF generator then yields the pseudo-distance in each.
fn white(shape: Shape<Contour>) -> Shape<ColoredContour> {
    Shape {
        contours: shape
            .contours
            .into_iter()
            .map(|c| ColoredContour { segments: c.segments.into_iter().map(|segment| ColoredSegment { segment, color: Color::WHITE }).collect() })
            .collect(),
    }
}

impl Bake for Msdf {
    type Options = Options;
    const ID: &'static str = "msdf";
    const INPUTS: &'static [&'static str] = &["ttf", "otf"];
    const OUTPUTS: &'static [&'static str] = &["<name>.png", "<name>.json"];

    fn bake(&self, input: &Path, o: &Options, out: &Path, ctx: &Ctx) -> Result<Value> {
        ctx.step(0.0)?;
        let stem = input.file_stem().unwrap_or_default().to_string_lossy();
        let bytes = fs::read(input)?;
        let face = Face::parse(&bytes, 0).context("cannot parse font")?;
        let em = face.units_per_em() as f64;

        let mut chars: Vec<char> = o.charset.chars().collect();
        chars.sort_unstable();
        chars.dedup();
        let (glyphs, missing): (Vec<_>, Vec<_>) = chars.iter().map(|&c| (c, place(&face, c, o))).partition(|(_, g)| g.is_some());
        let glyphs: Vec<Glyph> = glyphs.into_iter().filter_map(|(_, g)| g).collect();
        let missing: String = missing.into_iter().map(|(c, _)| c).collect();
        if glyphs.is_empty() {
            bail!("the font has none of the charset's glyphs");
        }

        let boxed: Vec<&Glyph> = glyphs.iter().filter(|g| g.rect.is_some()).collect();
        let sizes: Vec<(u32, u32)> = boxed.iter().map(|g| g.rect.map(|r| (r.2, r.3)).unwrap()).collect();
        // Smallest power-of-two square that fits, so the atlas stays square-ish instead of one wide strip.
        let area: u64 = sizes.iter().map(|&(w, h)| w as u64 * h as u64).sum();
        let mut side = ((area as f64).sqrt() as u32).next_power_of_two().clamp(64, o.atlas_size);
        let packing = loop {
            match atlas::pack(&sizes, side, 0, 1, 1) {
                Ok(p) => break p,
                Err(_) if side < o.atlas_size => side = (side * 2).min(o.atlas_size),
                Err(e) => bail!("{e}: raise atlas_size or lower glyph_size"),
            }
        };
        let page = packing.pages.first().copied().unwrap_or(atlas::Page { w: 1, h: 1 });
        let (aw, ah) = (page.w.max(1), page.h.max(1));

        let done = AtomicUsize::new(0);
        let images = boxed
            .par_iter()
            .map(|g| {
                let img = render(&face, g, o);
                ctx.step(done.fetch_add(1, Ordering::Relaxed) as f32 / boxed.len() as f32 * 0.9)?;
                img
            })
            .collect::<Result<Vec<_>>>()?;
        let mut sheet = RgbaImage::new(aw, ah);
        for (img, r) in images.iter().zip(&packing.rects) {
            imageops::replace(&mut sheet, img, r.x as i64, r.y as i64);
        }
        let png = format!("{stem}.png");
        match o.mode {
            Mode::Sdf | Mode::Psdf => GrayImage::from_fn(aw, ah, |x, y| image::Luma([sheet.get_pixel(x, y)[0]])).save(out.join(&png))?,
            Mode::Msdf => image::DynamicImage::ImageRgba8(sheet).to_rgb8().save(out.join(&png))?,
            Mode::Mtsdf => sheet.save(out.join(&png))?,
        }

        let s = o.glyph_size;
        let mut rects = packing.rects.iter();
        let glyph_json: Vec<Value> = glyphs
            .iter()
            .map(|g| {
                let Some((tx, ty, w, h)) = g.rect else { return json!({ "unicode": g.unicode, "advance": g.advance }) };
                let r = rects.next().unwrap();
                let y = (ah - r.y - h) as f64; // yOrigin bottom
                json!({
                    "unicode": g.unicode,
                    "advance": g.advance,
                    "planeBounds": { "left": -tx + 0.5 / s, "bottom": -ty + 0.5 / s, "right": -tx + (w as f64 - 0.5) / s, "top": -ty + (h as f64 - 0.5) / s },
                    "atlasBounds": { "left": r.x as f64 + 0.5, "bottom": y + 0.5, "right": (r.x + w) as f64 - 0.5, "top": y + h as f64 - 0.5 },
                })
            })
            .collect();
        // 'kern' table only, like msdf-atlas-gen (FreeType's FT_Get_Kerning)
        let kern = face.tables().kern.map(|k| k.subtables.into_iter().filter(|t| t.horizontal && !t.variable).collect::<Vec<_>>()).unwrap_or_default();
        let kerning: Vec<Value> = glyphs
            .iter()
            .flat_map(|a| glyphs.iter().map(move |b| (a, b)))
            .filter_map(|(a, b)| {
                let k: i32 = kern.iter().filter_map(|t| t.glyphs_kerning(a.id, b.id)).map(i32::from).sum();
                (k != 0).then(|| json!({ "unicode1": a.unicode, "unicode2": b.unicode, "advance": k as f64 / em }))
            })
            .collect();
        let underline = face.underline_metrics();
        let font = json!({
            "atlas": { "type": o.mode, "distanceRange": o.distance_range, "distanceRangeMiddle": 0, "size": s, "width": aw, "height": ah, "yOrigin": "bottom" },
            "metrics": {
                "emSize": 1,
                "lineHeight": (face.ascender() as f64 - face.descender() as f64 + face.line_gap() as f64) / em,
                "ascender": face.ascender() as f64 / em,
                "descender": face.descender() as f64 / em,
                "underlineY": underline.map_or(0.0, |u| u.position as f64 / em),
                "underlineThickness": underline.map_or(0.0, |u| u.thickness as f64 / em),
            },
            "glyphs": glyph_json,
            "kerning": kerning,
        });
        let json_file = format!("{stem}.json");
        fs::write(out.join(&json_file), serde_json::to_vec_pretty(&font)?)?;
        ctx.step(1.0)?;
        Ok(json!({ "png": png, "json": json_file, "width": aw, "height": ah, "glyphs": glyphs.len(), "missing": missing, "kerning_pairs": kerning.len() }))
    }
}

#[cfg(test)]
mod tests;
