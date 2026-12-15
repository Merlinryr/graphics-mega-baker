//! glTF → GLB where materials with the same setup share one KTX2 atlas per texture slot.
//! UVs are baked into new accessors, so the grouped primitives can use one material.
use std::{collections::BTreeMap, fs, path::Path};

use anyhow::Result;
use baker_core::Ctx;
use gltf_inspect::{arr, s, texture_refs, u};
use image::{DynamicImage, RgbaImage, imageops::FilterType};
use serde_json::{Value, json};

use crate::{
    atlas::{Options, blit, box_mips},
    encode::{self, Params},
    gltf::{EXT, Out, open, slot_kind},
    ratio,
};

/// A primitive's UVs as (u, v) pairs, or why they can't be remapped.
fn uvs(g: &gltf_inspect::Gltf, acc: u64) -> Result<Vec<[f32; 2]>, String> {
    let a = arr(&g.json, "accessors").get(acc as usize).ok_or("missing UV accessor")?;
    if u(a, "componentType") != Some(5126) || s(a, "type") != "VEC2" || a.get("sparse").is_some() {
        return Err("UVs are not plain float VEC2".into());
    }
    let bv = u(a, "bufferView").ok_or("UV accessor has no buffer view")?;
    let (data, _) = g.view(bv).ok_or("UV buffer view has no data")?;
    let stride = u(&arr(&g.json, "bufferViews")[bv as usize], "byteStride").unwrap_or(8) as usize;
    let off = u(a, "byteOffset").unwrap_or(0) as usize;
    let f = |o: usize| data.get(o..o + 4).map(|b| f32::from_le_bytes(b.try_into().unwrap()));
    (0..u(a, "count").unwrap_or(0) as usize)
        .map(|i| {
            let o = off + i * stride;
            let uv = [f(o).ok_or("UV data out of range")?, f(o + 4).ok_or("UV data out of range")?];
            match uv.iter().all(|c| (-1e-4..=1.0001).contains(c)) {
                true => Ok(uv),
                false => Err("UVs leave 0..1 (tiling)".to_string()),
            }
        })
        .collect()
}

/// Same JSON with object keys sorted, so key order never splits a group.
fn canonical(v: &Value) -> Value {
    match v {
        Value::Object(o) => {
            let mut keys: Vec<_> = o.iter().collect();
            keys.sort_by(|a, b| a.0.cmp(b.0));
            Value::Object(keys.into_iter().map(|(k, v)| (k.clone(), canonical(v))).collect())
        }
        Value::Array(a) => Value::Array(a.iter().map(canonical).collect()),
        v => v.clone(),
    }
}

pub fn run(input: &Path, o: &Options, out: &Path, ctx: &Ctx) -> Result<Value> {
    let src = fs::read(input)?;
    let g = open(&src, input)?;
    let j = &g.json;
    let prims: Vec<(usize, usize, &Value)> = arr(j, "meshes")
        .iter()
        .enumerate()
        .flat_map(|(m, mesh)| arr(mesh, "primitives").iter().enumerate().map(move |(p, pr)| (m, p, pr)))
        .collect();

    // Eligible materials, grouped by their setup with texture indices blanked out.
    let mut groups: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    let mut skipped = vec![];
    let mut texcoord: BTreeMap<usize, u64> = BTreeMap::new();
    for (mi, m) in arr(j, "materials").iter().enumerate() {
        let refs = texture_refs(m);
        let check = || -> Result<(String, u64), String> {
            if refs.is_empty() {
                return Err("no textures".into());
            }
            let mut key = m.clone();
            if let Some(k) = key.as_object_mut() {
                k.remove("name");
            }
            let mut tc = None;
            for (path, idx) in &refs {
                let info = m.pointer(&format!("/{path}")).unwrap();
                if info.get("extensions").is_some() {
                    return Err(format!("{path} has texture extensions (e.g. KHR_texture_transform)"));
                }
                let t = u(info, "texCoord").unwrap_or(0);
                if *tc.get_or_insert(t) != t {
                    return Err("textures use different UV sets".into());
                }
                let tex = idx.as_u64().and_then(|i| arr(j, "textures").get(i as usize)).ok_or(format!("{path} has no texture"))?;
                u(tex, "source").ok_or(format!("{path} has no PNG/JPG source"))?;
                if let Some(i) = key.pointer_mut(&format!("/{path}/index")) {
                    *i = json!(0);
                }
            }
            let tc = tc.unwrap();
            for (_, _, p) in prims.iter().filter(|(_, _, p)| u(p, "material") == Some(mi as u64)) {
                let acc = p["attributes"][format!("TEXCOORD_{tc}")].as_u64().ok_or("a primitive lacks the UV set")?;
                uvs(&g, acc)?;
            }
            Ok((canonical(&key).to_string(), tc))
        };
        match check() {
            Ok((key, tc)) => {
                texcoord.insert(mi, tc);
                groups.entry(key).or_default().push(mi);
            }
            Err(reason) => skipped.push(json!({ "material": mi, "name": s(m, "name"), "reason": reason })),
        }
    }
    for (_, ms) in groups.iter().filter(|(_, ms)| ms.len() < 2) {
        skipped.push(json!({ "material": ms[0], "name": s(&arr(j, "materials")[ms[0]], "name"), "reason": "no other material shares its setup" }));
    }
    let groups: Vec<Vec<usize>> = groups.into_values().filter(|ms| ms.len() > 1).collect();

    let mut o_ = Out::new(&g, &BTreeMap::new())?;
    let align = 4 << (o.mip_levels.clamp(1, 8) - 1);
    let mut report = vec![];
    for (gi, ms) in groups.iter().enumerate() {
        ctx.step(gi as f32 / groups.len() as f32)?;
        let mat = |mi: usize| &arr(j, "materials")[mi];
        let slots: Vec<String> = texture_refs(mat(ms[0])).into_iter().map(|(p, _)| p).collect();
        // images[material][slot]
        let images: Vec<Vec<RgbaImage>> = ms
            .iter()
            .map(|&mi| {
                texture_refs(mat(mi))
                    .iter()
                    .map(|(_, idx)| {
                        let tex = &arr(j, "textures")[idx.as_u64().unwrap() as usize];
                        let img = &arr(j, "images")[u(tex, "source").unwrap() as usize];
                        let bytes = g.image(img).0.ok_or_else(|| anyhow::anyhow!("image without data"))?;
                        Ok(image::load_from_memory(&bytes)?.to_rgba8())
                    })
                    .collect::<Result<Vec<_>>>()
            })
            .collect::<Result<_>>()?;
        // Every slot of a material shares one rect: its largest image.
        let sizes: Vec<(u32, u32)> = images.iter().map(|s| s.iter().fold((1, 1), |(w, h), i| (w.max(i.width()), h.max(i.height())))).collect();
        let pack = match atlas::pack(&sizes, o.max_size, o.padding, align, 1) {
            Ok(p) => p,
            Err(e) => {
                let names: Vec<_> = ms.iter().map(|&mi| s(mat(mi), "name")).collect();
                skipped.push(json!({ "materials": names, "reason": e }));
                continue;
            }
        };
        let page = pack.pages[0];
        let mut merged = mat(ms[0]).clone();
        merged["name"] = json!(format!("atlas_{gi}"));
        for (si, slot) in slots.iter().enumerate() {
            let mut img = RgbaImage::new(page.w, page.h);
            for ((imgs, r), sz) in images.iter().zip(&pack.rects).zip(&sizes) {
                let src = DynamicImage::ImageRgba8(imgs[si].clone()).resize_exact(sz.0, sz.1, FilterType::Lanczos3).to_rgba8();
                blit(&mut img, &src, r.x, r.y, if o.extrude { o.padding } else { 0 });
            }
            let levels: Vec<Vec<DynamicImage>> = box_mips(img, o.mip_levels).into_iter().map(|l| vec![l.into()]).collect();
            let ktx = encode::encode(&levels, &Params { codec: o.codec, quality: o.quality, kind: slot_kind(slot), rdo: 0.0 })?;
            let view = o_.push_view(&ktx);
            let image = o_.add("images", json!({ "bufferView": view, "mimeType": "image/ktx2", "name": format!("atlas_{gi}_{}", slot.rsplit('/').next().unwrap()) }));
            let tex = o_.add("textures", json!({ "extensions": { EXT: { "source": image } } }));
            if let Some(i) = merged.pointer_mut(&format!("/{slot}/index")) {
                *i = json!(tex);
            }
        }
        let new_mat = o_.add("materials", merged);

        // Remap each primitive's UVs into its material's rect; one new accessor per (accessor, material).
        let mut remapped: BTreeMap<(u64, usize), usize> = BTreeMap::new();
        for (k, &mi) in ms.iter().enumerate() {
            let r = pack.rects[k];
            let tc = format!("TEXCOORD_{}", texcoord[&mi]);
            for &(m, p, pr) in prims.iter().filter(|(_, _, p)| u(p, "material") == Some(mi as u64)) {
                let acc = pr["attributes"][&tc].as_u64().unwrap();
                let new_acc = match remapped.get(&(acc, mi)) {
                    Some(a) => *a,
                    None => {
                        let (pw, ph) = (page.w as f32, page.h as f32);
                        let uv: Vec<[f32; 2]> = uvs(&g, acc).map_err(anyhow::Error::msg)?.iter().map(|[a, b]| [(r.x as f32 + a * r.w as f32) / pw, (r.y as f32 + b * r.h as f32) / ph]).collect();
                        let bytes: Vec<u8> = uv.iter().flatten().flat_map(|f| f.to_le_bytes()).collect();
                        let lo = uv.iter().fold([f32::MAX; 2], |m, v| [m[0].min(v[0]), m[1].min(v[1])]);
                        let hi = uv.iter().fold([f32::MIN; 2], |m, v| [m[0].max(v[0]), m[1].max(v[1])]);
                        let view = o_.push_view(&bytes);
                        let a = o_.add("accessors", json!({ "bufferView": view, "componentType": 5126, "count": uv.len(), "type": "VEC2", "min": lo, "max": hi }));
                        remapped.insert((acc, mi), a);
                        a
                    }
                };
                let prim = &mut o_.j["meshes"][m]["primitives"][p];
                prim["attributes"][&tc] = json!(new_acc);
                prim["material"] = json!(new_mat);
            }
        }
        report.push(json!({ "material": new_mat, "merged": ms.iter().map(|&mi| s(mat(mi), "name")).collect::<Vec<_>>(), "slots": slots, "width": page.w, "height": page.h }));
    }
    if !report.is_empty() {
        o_.require(EXT);
    }
    let used = |j: &Value| prims.iter().map(|(m, p, _)| j["meshes"][*m]["primitives"][*p]["material"].as_i64().unwrap_or(-1)).collect::<std::collections::BTreeSet<_>>().len();
    let (before, after) = (used(j), used(&o_.j));
    let file = format!("{}.glb", input.file_stem().unwrap_or_default().to_string_lossy());
    // shortcut: replaced materials and images stay in the file unused; prune them (or run a glTF prune) if size matters.
    let glb = o_.glb()?;
    fs::write(out.join(&file), &glb)?;
    ctx.step(1.0)?;
    Ok(json!({ "mode": "gltf", "file": file, "materials_before": before, "materials_after": after,
               "source_bytes": src.len(), "bytes": glb.len(), "ratio": ratio(src.len(), glb.len()), "atlases": report, "skipped": skipped }))
}
