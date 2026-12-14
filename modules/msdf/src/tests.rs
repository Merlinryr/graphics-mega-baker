use std::{fs, path::PathBuf, process::Command, sync::atomic::AtomicBool};

use baker_core::{Ctx, Module};
use serde_json::{Value, json};

use crate::Msdf;

const FONTS: &[&str] = &["C:/Windows/Fonts/arial.ttf", "/System/Library/Fonts/Supplemental/Arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"];

fn font() -> Option<PathBuf> {
    FONTS.iter().map(PathBuf::from).find(|p| p.exists())
}

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("baker-msdf-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}

fn bake(font: &std::path::Path, opts: Value, out: &std::path::Path) -> (Value, Value) {
    let cancel = AtomicBool::new(false);
    let r = Msdf.run(font, opts, out, &Ctx { progress: &|_| {}, cancel: &cancel }).unwrap();
    let j = serde_json::from_slice(&fs::read(out.join(r["data"]["json"].as_str().unwrap())).unwrap()).unwrap();
    (r["data"].clone(), j)
}

/// Every mode: glyph boxes in bounds, inside of 'I' reads as inside, box corner as outside, missing chars reported.
#[test]
fn modes() {
    let Some(font) = font() else { return eprintln!("no system font, skipped") };
    for mode in ["sdf", "psdf", "msdf", "mtsdf"] {
        let out = tmp(mode);
        let (data, j) = bake(&font, json!({ "mode": mode, "charset": "I A\u{e000}" }), &out);
        assert_eq!(data["glyphs"], 3, "{mode}");
        assert_eq!(data["missing"], "\u{e000}");
        let img = image::open(out.join(data["png"].as_str().unwrap())).unwrap().to_rgba8();
        let (w, h) = (j["atlas"]["width"].as_f64().unwrap(), j["atlas"]["height"].as_f64().unwrap());
        assert_eq!((img.width() as f64, img.height() as f64), (w, h));
        let glyph = |c: char| j["glyphs"].as_array().unwrap().iter().find(|g| g["unicode"] == c as u32).unwrap().clone();
        assert!(glyph(' ').get("atlasBounds").is_none() && glyph(' ')["advance"].as_f64().unwrap() > 0.0);
        let b = &glyph('I')["atlasBounds"];
        let [l, bt, r, t] = ["left", "bottom", "right", "top"].map(|k| b[k].as_f64().unwrap());
        assert!(l >= 0.0 && bt >= 0.0 && r <= w && t <= h);
        let px = |x: f64, y: f64| {
            let p = img.get_pixel(x as u32, (h - y) as u32); // yOrigin bottom
            let mut c = [p[0], p[1], p[2]];
            c.sort();
            c[1]
        };
        assert!(px((l + r) / 2.0, (bt + t) / 2.0) > 160, "{mode} inside");
        assert!(px(l, t - 1.0) < 96, "{mode} outside");
    }
}

#[test]
fn deterministic_and_errors() {
    let Some(font) = font() else { return };
    let (a, b) = (tmp("det-a"), tmp("det-b"));
    bake(&font, json!({}), &a);
    bake(&font, json!({}), &b);
    for f in ["arial.png", "arial.json"].iter().filter(|f| a.join(f).exists()) {
        assert_eq!(fs::read(a.join(f)).unwrap(), fs::read(b.join(f)).unwrap());
    }
    let cancel = AtomicBool::new(false);
    let ctx = Ctx { progress: &|_| {}, cancel: &cancel };
    assert!(Msdf.run(&font, json!({ "atlas_size": 64, "glyph_size": 128 }), &a, &ctx).is_err());
    assert!(Msdf.run(&font, json!({ "charset": "\u{e000}" }), &a, &ctx).is_err());
}

/// V1, only when msdf-atlas-gen is installed: same glyph boxes as the reference.
#[test]
fn matches_msdf_atlas_gen() {
    let Some(font) = font() else { return };
    let out = tmp("ref");
    let (_, ours) = bake(&font, json!({ "charset": "AgW%" }), &out);
    let r = Command::new("msdf-atlas-gen")
        .args(["-font", font.to_str().unwrap(), "-chars", "\"AgW%\"", "-type", "msdf", "-size", "32", "-pxrange", "4"])
        .args(["-json", out.join("ref.json").to_str().unwrap(), "-imageout", out.join("ref.png").to_str().unwrap()])
        .output();
    let Some(r) = r.ok().filter(|r| r.status.success()) else { return };
    let theirs: Value = serde_json::from_slice(&fs::read(out.join("ref.json")).unwrap()).unwrap();
    for g in theirs["glyphs"].as_array().unwrap() {
        let o = ours["glyphs"].as_array().unwrap().iter().find(|o| o["unicode"] == g["unicode"]).unwrap();
        for k in ["left", "bottom", "right", "top"] {
            let (a, b) = (o["planeBounds"][k].as_f64().unwrap_or(0.0), g["planeBounds"][k].as_f64().unwrap_or(0.0));
            assert!((a - b).abs() < 1e-3, "{} {k}: {a} vs {b} ({})", g["unicode"], String::from_utf8_lossy(&r.stdout));
        }
    }
}
