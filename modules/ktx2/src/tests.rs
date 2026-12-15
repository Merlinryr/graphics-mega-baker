use std::{fs, path::PathBuf, process::Command, sync::atomic::AtomicBool};

use baker_core::{Ctx, Module};
use image::{Rgba, RgbaImage};
use serde_json::{Value, json};

use crate::{Atlas, Ktx2, Resize, atlas, encode::Kind, target_size};

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("baker-ktx2-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}

fn run(m: &dyn Module, input: &std::path::Path, opts: Value, out: &std::path::Path) -> Value {
    let cancel = AtomicBool::new(false);
    m.run(input, opts, out, &Ctx { progress: &|_| {}, cancel: &cancel }).unwrap()["data"].clone()
}

/// V1, only when KTX-Software is installed.
fn validate(p: &std::path::Path, args: &[&str]) {
    if let Ok(o) = Command::new("ktx").arg("validate").args(args).arg(p).output() {
        assert!(o.status.success(), "{}: {}", p.display(), String::from_utf8_lossy(&o.stdout));
    }
}

fn png(path: &std::path::Path, w: u32, h: u32, c: [u8; 4]) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    RgbaImage::from_fn(w, h, |x, y| if (x / 2 + y / 2) % 2 == 0 { Rgba(c) } else { Rgba([0, 0, 0, 255]) }).save(path).unwrap();
}

#[test]
fn sizes_and_kinds() {
    assert_eq!(target_size(100, 50, 0, Resize::Keep), (100, 50));
    assert_eq!(target_size(101, 50, 0, Resize::MultipleOf4), (104, 52));
    assert_eq!(target_size(1000, 500, 256, Resize::MultipleOf4), (256, 128));
    assert_eq!(target_size(100, 40, 0, Resize::PowerOfTwo), (128, 32));
    assert_eq!(target_size(3000, 3000, 2048, Resize::PowerOfTwo), (2048, 2048));
    assert_eq!(Kind::Auto.resolve("brick_N.png"), Kind::Normal);
    assert_eq!(Kind::Auto.resolve("brick_orm.png"), Kind::Linear);
    assert_eq!(Kind::Auto.resolve("brick.png"), Kind::Color);
    assert_eq!(Kind::Linear.resolve("brick_n.png"), Kind::Linear);
}

#[test]
fn single_pack_and_back() {
    let d = tmp("single");
    png(&d.join("rough.png"), 30, 18, [200, 10, 10, 255]);
    png(&d.join("metal.png"), 30, 18, [10, 200, 10, 255]);
    let r = run(&Ktx2, &d.join("rough.png"), json!({ "codec": "uastc", "channel_g": "rough.png:r", "channel_b": "metal.png:g", "channel_r": "1", "kind": "linear" }), &d.join("out"));
    assert_eq!((r["width"].as_u64(), r["height"].as_u64(), r["kind"].as_str()), (Some(32), Some(20), Some("linear")));
    let out = d.join("out/rough.ktx2");
    validate(&out, &[]);
    let back = run(&Ktx2, &out, Value::Null, &d.join("back"));
    assert_eq!(back["width"], 32);
    let img = image::open(d.join("back/rough.png")).unwrap().to_rgba8();
    let p = img.get_pixel(0, 0);
    assert!(p[0] > 240 && p[1] > 150 && p[2] > 150, "packed channels lost: {p:?}");
}

#[test]
fn rdo_sweep_trades_psnr_for_bytes() {
    let d = tmp("rdo");
    // smooth noise: RDO has something to trade, unlike a flat checker
    RgbaImage::from_fn(128, 128, |x, y| {
        let n = ((x * 7919 + y * 104729) % 251) as u8 / 8;
        Rgba([(x * 2) as u8 + n, (y * 2) as u8 + n, ((x + y) as u8).wrapping_add(n), 255])
    })
    .save(d.join("tex.png"))
    .unwrap();
    let r = run(&Ktx2, &d.join("tex.png"), json!({ "codec": "uastc", "mipmaps": false, "rdo_sweep": true }), &d.join("out"));
    let c = r["curve"].as_array().unwrap();
    assert_eq!(c.len(), 5);
    let (first, last) = (&c[0], &c[4]);
    assert_eq!(first["bytes"], r["bytes"], "λ 0 is the plain encode");
    assert!(last["bytes"].as_u64() < first["bytes"].as_u64(), "{c:?}");
    assert!(last["psnr"].as_f64() <= first["psnr"].as_f64(), "{c:?}");
    assert!(first["psnr"].as_f64().unwrap() > 30.0, "{c:?}");
    assert!(d.join("out/tex.rdo4.ktx2").exists());
}

#[test]
fn float_source_psnr_compares_encoded_texels() {
    // a linear-float colour source is stored with the sRGB curve; PSNR must compare against that, not the raw floats
    let d = tmp("exr");
    image::Rgb32FImage::from_fn(64, 64, |x, y| image::Rgb([x as f32 / 64.0, y as f32 / 64.0, 0.2])).save(d.join("sky.exr")).unwrap();
    let r = run(&Ktx2, &d.join("sky.exr"), json!({ "codec": "uastc", "mipmaps": false, "kind": "color" }), &d.join("out"));
    assert!(r["psnr"].as_f64().unwrap() > 40.0, "{r}");
}

#[test]
fn psnr_matches_formula() {
    // V2: one channel off by 10 in every texel → MSE 100/3
    let a = RgbaImage::from_pixel(4, 4, Rgba([100, 100, 100, 255]));
    let b = RgbaImage::from_pixel(4, 4, Rgba([110, 100, 100, 0]));
    assert_eq!(crate::psnr(&a, &b), Some(((10.0 * (255f64.powi(2) * 3.0 / 100.0).log10()) * 100.0).round() / 100.0));
    assert_eq!(crate::psnr(&a, &a), None);
}

#[test]
fn batch_mirrors_and_skips_unchanged() {
    let d = tmp("batch");
    let src = d.join("src");
    png(&src.join("a.png"), 8, 8, [255, 0, 0, 255]);
    png(&src.join("sub/b_n.png"), 8, 8, [128, 128, 255, 255]);
    fs::write(src.join("sub/broken.png"), b"nope").unwrap();
    fs::write(src.join("readme.txt"), b"ignored").unwrap();
    let out = d.join("out");
    let r = run(&Ktx2, &src, json!({ "quality": 0 }), &out);
    assert_eq!((r["files"].as_u64(), r["converted"].as_u64(), r["failed"].as_u64()), (Some(3), Some(2), Some(1)));
    assert_eq!(r["results"][1]["kind"], "normal");
    validate(&out.join("sub/b_n.ktx2"), &[]);
    // V6
    let again = run(&Ktx2, &src, json!({ "quality": 0 }), &out);
    assert_eq!((again["converted"].as_u64(), again["skipped"].as_u64()), (Some(0), Some(2)));
    let changed = run(&Ktx2, &src, json!({ "quality": 1 }), &out);
    assert_eq!(changed["converted"], 2);
}

#[test]
fn gltf_textures_become_basisu() {
    let d = tmp("gltf");
    png(&d.join("albedo.png"), 10, 10, [255, 128, 0, 255]);
    png(&d.join("normal.png"), 8, 8, [128, 128, 255, 255]);
    let pos: Vec<u8> = [0f32, 0., 0., 1., 0., 0., 0., 1., 0.].iter().flat_map(|f| f.to_le_bytes()).collect();
    fs::write(d.join("tri.bin"), &pos).unwrap();
    let gltf = json!({
        "asset": { "version": "2.0" },
        "buffers": [{ "uri": "tri.bin", "byteLength": 36 }],
        "bufferViews": [{ "buffer": 0, "byteLength": 36 }],
        "accessors": [{ "bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0, 0, 0], "max": [1, 1, 0] }],
        "images": [{ "uri": "albedo.png" }, { "uri": "normal.png" }],
        "textures": [{ "source": 0 }, { "source": 1 }],
        "materials": [{ "pbrMetallicRoughness": { "baseColorTexture": { "index": 0 } }, "normalTexture": { "index": 1 } }],
        "meshes": [{ "primitives": [{ "attributes": { "POSITION": 0 }, "material": 0 }] }],
        "nodes": [{ "mesh": 0 }],
        "scenes": [{ "nodes": [0] }],
    });
    fs::write(d.join("m.gltf"), gltf.to_string()).unwrap();
    let r = run(&Ktx2, &d.join("m.gltf"), json!({ "mipmaps": false }), &d.join("out"));
    assert_eq!(r["images"][0]["kind"], "color");
    assert_eq!(r["images"][1]["kind"], "normal");
    assert_eq!(r["images"][0]["width"], 12);
    let glb = fs::read(d.join("out/m.glb")).unwrap();
    let rep = gltf_inspect::inspect(&glb, &d);
    assert_eq!(rep["errors"], json!([]), "{rep:#}");
    let text = String::from_utf8_lossy(&glb[20..20 + u32::from_le_bytes(glb[12..16].try_into().unwrap()) as usize]).into_owned();
    let j: Value = serde_json::from_str(text.trim_end()).unwrap();
    assert_eq!(j["textures"][1]["extensions"]["KHR_texture_basisu"]["source"], 1);
    assert_eq!(j["extensionsRequired"], json!(["KHR_texture_basisu"]));
    assert_eq!(j["images"][0]["mimeType"], "image/ktx2");
    // Each embedded KTX2 passes the glTF profile of `ktx validate`.
    let bin = &glb[20 + text.len() + 8..];
    for img in j["images"].as_array().unwrap() {
        let v = &j["bufferViews"][img["bufferView"].as_u64().unwrap() as usize];
        let (o, l) = (v["byteOffset"].as_u64().unwrap() as usize, v["byteLength"].as_u64().unwrap() as usize);
        let p = d.join(format!("img{o}.ktx2"));
        fs::write(&p, &bin[o..o + l]).unwrap();
        validate(&p, &["--gltf-basisu"]);
    }
    // The position data survived the BIN rebuild.
    let pv = &j["bufferViews"][0];
    let o = pv["byteOffset"].as_u64().unwrap() as usize;
    assert_eq!(&bin[o..o + 36], &pos[..]);
}

#[test]
fn gltf_atlas_merges_materials_and_remaps_uvs() {
    let d = tmp("gltf-atlas");
    png(&d.join("a.png"), 16, 16, [255, 0, 0, 255]);
    png(&d.join("b.png"), 8, 8, [0, 255, 0, 255]);
    let quad: Vec<f32> = vec![0., 0., 0., 1., 0., 0., 1., 1., 0.];
    let uv: Vec<f32> = vec![0., 0., 1., 0., 1., 1.];
    let bin: Vec<u8> = quad.iter().chain(&uv).flat_map(|f| f.to_le_bytes()).collect();
    fs::write(d.join("m.bin"), &bin).unwrap();
    let mat = |t: u32| json!({ "name": format!("m{t}"), "pbrMetallicRoughness": { "baseColorTexture": { "index": t }, "metallicFactor": 0 } });
    let prim = |m: u32| json!({ "attributes": { "POSITION": 0, "TEXCOORD_0": 1 }, "material": m });
    let gltf = json!({
        "asset": { "version": "2.0" },
        "buffers": [{ "uri": "m.bin", "byteLength": 60 }],
        "bufferViews": [{ "buffer": 0, "byteLength": 36 }, { "buffer": 0, "byteOffset": 36, "byteLength": 24 }],
        "accessors": [
            { "bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0, 0, 0], "max": [1, 1, 0] },
            { "bufferView": 1, "componentType": 5126, "count": 3, "type": "VEC2" }
        ],
        "images": [{ "uri": "a.png" }, { "uri": "b.png" }],
        "textures": [{ "source": 0 }, { "source": 1 }],
        "materials": [mat(0), mat(1), { "name": "plain" }],
        "meshes": [{ "primitives": [prim(0), prim(1), prim(2)] }],
        "nodes": [{ "mesh": 0 }],
        "scenes": [{ "nodes": [0] }],
    });
    fs::write(d.join("m.gltf"), gltf.to_string()).unwrap();
    let r = run(&Atlas, &d.join("m.gltf"), json!({ "quality": 0, "mip_levels": 2 }), &d.join("out"));
    assert_eq!((r["materials_before"].as_u64(), r["materials_after"].as_u64()), (Some(3), Some(2)), "{r:#}");
    assert_eq!(r["skipped"][0]["name"], "plain");
    let glb = fs::read(d.join("out/m.glb")).unwrap();
    let rep = gltf_inspect::inspect(&glb, &d);
    assert_eq!(rep["errors"], json!([]), "{rep:#}");
    let len = u32::from_le_bytes(glb[12..16].try_into().unwrap()) as usize;
    let j: Value = serde_json::from_str(String::from_utf8_lossy(&glb[20..20 + len]).trim_end()).unwrap();
    let (a, b) = (&j["meshes"][0]["primitives"][0], &j["meshes"][0]["primitives"][1]);
    assert_eq!(a["material"], b["material"]);
    // Both UV sets now live in disjoint rects of the 0..1 atlas.
    let (ma, mb) = (&j["accessors"][a["attributes"]["TEXCOORD_0"].as_u64().unwrap() as usize], &j["accessors"][b["attributes"]["TEXCOORD_0"].as_u64().unwrap() as usize]);
    let ab = |m: &Value, k: &str, i: usize| m[k][i].as_f64().unwrap();
    assert!(ab(ma, "max", 0) <= ab(mb, "min", 0) || ab(mb, "max", 0) <= ab(ma, "min", 0) || ab(ma, "max", 1) <= ab(mb, "min", 1) || ab(mb, "max", 1) <= ab(ma, "min", 1));
}

// V4: at every kept mip level, each image's slot holds only its own color (solid images make bleed exact to detect).
#[test]
fn atlas_has_no_bleed_at_any_mip() {
    let colors: Vec<[u8; 4]> = (0..12u32).map(|i| [(i * 20) as u8, (255 - i * 20) as u8, (i * 77 % 255) as u8, 255]).collect();
    let imgs: Vec<RgbaImage> = colors.iter().enumerate().map(|(i, c)| RgbaImage::from_pixel(5 + i as u32 * 7, 9 + i as u32 * 3, Rgba(*c))).collect();
    let o = atlas::Options { max_size: 128, padding: 2, mip_levels: 4, ..Default::default() };
    let (pages, pack) = atlas::pages(&imgs, &o).unwrap();
    assert!(pages.len() > 1);
    let align = 4 << (o.mip_levels - 1);
    for (p, page) in pages.into_iter().enumerate() {
        for (l, mip) in atlas::box_mips(page, o.mip_levels).iter().enumerate() {
            for (r, c) in pack.rects.iter().zip(&colors).filter(|(r, _)| r.page as usize == p) {
                let (sx, sy) = (r.x - o.padding, r.y - o.padding);
                let (sw, sh) = ((r.w + 2 * o.padding).div_ceil(align) * align, (r.h + 2 * o.padding).div_ceil(align) * align);
                // The used part of the slot (image + padding), scaled to this level.
                let (x0, y0, x1, y1) = (sx >> l, sy >> l, (sx + r.w + 2 * o.padding) >> l, (sy + r.h + 2 * o.padding) >> l);
                assert!(sw % (1 << l) == 0 && sh % (1 << l) == 0);
                for y in y0..y1.max(y0 + 1) {
                    for x in x0..x1.max(x0 + 1) {
                        let px = mip.get_pixel(x, y).0;
                        // texels straddling the unused slot tail average with transparent black: only check full ones
                        let full = ((x + 1) << l) <= sx + r.w + 2 * o.padding && ((y + 1) << l) <= sy + r.h + 2 * o.padding;
                        if full {
                            assert_eq!(px, *c, "page {p} level {l} at {x},{y}");
                        }
                    }
                }
            }
        }
    }
}

#[test]
fn atlas_pages_and_array_validate() {
    let d = tmp("atlas");
    for i in 0..5 {
        png(&d.join(format!("src/i{i}.png")), 12 + i * 5, 10, [i as u8 * 50, 100, 200, 255]);
    }
    let r = run(&Atlas, &d.join("src"), json!({ "max_size": 64, "quality": 0 }), &d.join("pages"));
    assert_eq!(r["images"].as_array().unwrap().len(), 5);
    for p in r["pages"].as_array().unwrap() {
        validate(&d.join("pages").join(p["file"].as_str().unwrap()), &[]);
    }
    let meta: Value = serde_json::from_slice(&fs::read(d.join("pages/atlas.json")).unwrap()).unwrap();
    assert_eq!(meta, r);
    let a = run(&Atlas, &d.join("src"), json!({ "layout": "array", "quality": 0 }), &d.join("array"));
    assert_eq!(a["pages"][0]["layers"], 5);
    validate(&d.join("array/atlas.ktx2"), &[]);
}

#[test]
fn presets_merge_under_overrides() {
    let d = tmp("presets");
    // SAFETY: the only test that reads BAKER_PRESETS.
    unsafe { std::env::set_var("BAKER_PRESETS", d.join("presets")) };
    baker_core::save_preset("ktx2", "web", &json!({ "codec": "uastc", "quality": 0, "mipmaps": false })).unwrap();
    assert_eq!(baker_core::presets("ktx2"), ["web"]);
    assert!(baker_core::save_preset("ktx2", "../evil", &json!({})).is_err());
    png(&d.join("a.png"), 8, 8, [1, 2, 3, 255]);
    let cancel = AtomicBool::new(false);
    let rep = Ktx2.run(&d.join("a.png"), json!({ "preset": "web", "quality": 1 }), &d.join("out"), &Ctx { progress: &|_| {}, cancel: &cancel }).unwrap();
    assert_eq!((rep["options"]["codec"].as_str(), rep["options"]["quality"].as_u64(), rep["data"]["levels"].as_u64()), (Some("uastc"), Some(1), Some(1)));
}
