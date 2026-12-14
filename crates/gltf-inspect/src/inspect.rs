//! Inventory, counts and sizes. Every lookup is checked, so a malformed file only yields zeros.
use std::collections::BTreeSet;

use serde_json::{Value, json};

use crate::{Gltf, Issues, arr, elem_size, image, s, u};

/// Texture references of a material, at any depth (core slots and extensions): (path to the textureInfo, index).
pub fn texture_refs(m: &Value) -> Vec<(String, &Value)> {
    fn walk<'a>(v: &'a Value, path: &str, out: &mut Vec<(String, &'a Value)>) {
        for (k, c) in v.as_object().into_iter().flatten() {
            let p = if path.is_empty() {
                k.clone()
            } else {
                format!("{path}/{k}")
            };
            match c.get("index") {
                Some(i) if k.ends_with("Texture") => out.push((p, i)),
                _ => walk(c, &p, out),
            }
        }
    }
    let mut out = vec![];
    walk(m, "", &mut out);
    out
}

/// Image references of a texture: the core source and the image-format extensions.
pub fn texture_sources(t: &Value) -> Vec<(&'static str, &Value)> {
    [
        "source",
        "extensions/KHR_texture_basisu/source",
        "extensions/EXT_texture_webp/source",
        "extensions/EXT_texture_avif/source",
    ]
    .into_iter()
    .filter_map(|k| Some((k, t.pointer(&format!("/{k}"))?)))
    .collect()
}

fn mode_name(m: u64) -> &'static str {
    [
        "POINTS",
        "LINES",
        "LINE_LOOP",
        "LINE_STRIP",
        "TRIANGLES",
        "TRIANGLE_STRIP",
        "TRIANGLE_FAN",
    ]
    .get(m as usize)
    .copied()
    .unwrap_or("INVALID")
}

fn name(v: &Value) -> &str {
    s(v, "name")
}

pub fn run(g: &Gltf, file_bytes: usize, is: Issues) -> Value {
    let j = &g.json;
    let acc = arr(j, "accessors");
    let accessor = |x: Option<&Value>| x.and_then(Value::as_u64).and_then(|i| acc.get(i as usize));
    let count = |x: Option<&Value>| accessor(x).and_then(|a| u(a, "count")).unwrap_or(0);
    let bytes = |i: &u64| {
        acc.get(*i as usize).map_or(0, |a| {
            u(a, "count")
                .unwrap_or(0)
                .saturating_mul(elem_size(a).unwrap_or(0))
        })
    };
    let nodes = arr(j, "nodes");
    let instances_of =
        |key: &str, i: usize| nodes.iter().filter(|n| u(n, key) == Some(i as u64)).count();

    // (vertices, triangles, primitives) per mesh, for scene totals.
    let mut mesh_stats = vec![];
    let mut positions = BTreeSet::new();
    let meshes: Vec<Value> = arr(j, "meshes")
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let (mut verts, mut indices, mut tris) = (0u64, 0u64, 0u64);
            let (mut modes, mut attributes, mut used) =
                (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
            for p in arr(m, "primitives") {
                let pos = p.pointer("/attributes/POSITION");
                let n = count(pos);
                let ni = p.get("indices").map_or(n, |x| count(Some(x)));
                let mode = u(p, "mode").unwrap_or(4);
                verts = verts.saturating_add(n);
                indices = indices.saturating_add(p.get("indices").map_or(0, |_| ni));
                tris = tris.saturating_add(match mode {
                    4 => ni / 3,
                    5 | 6 => ni.saturating_sub(2),
                    _ => 0,
                });
                modes.insert(mode_name(mode));
                positions.extend(pos.and_then(Value::as_u64));
                for (k, x) in p
                    .get("attributes")
                    .and_then(Value::as_object)
                    .into_iter()
                    .flatten()
                {
                    attributes.insert(k.as_str());
                    used.extend(x.as_u64());
                }
                used.extend(p.get("indices").and_then(Value::as_u64));
                for t in arr(p, "targets") {
                    used.extend(
                        t.as_object()
                            .into_iter()
                            .flatten()
                            .filter_map(|(_, x)| x.as_u64()),
                    );
                }
            }
            let prims = arr(m, "primitives").len() as u64;
            mesh_stats.push((verts, tris, prims));
            json!({
                "name": name(m),
                "primitives": prims,
                "modes": modes,
                "vertices": verts,
                "indices": indices,
                "triangles": tris,
                "attributes": attributes,
                "targets": arr(m, "primitives").first().map_or(0, |p| arr(p, "targets").len()),
                "instances": instances_of("mesh", i),
                "bytes": used.iter().map(bytes).sum::<u64>(),
            })
        })
        .collect();

    // Walks a scene once per node (cycle-safe); EXT_mesh_gpu_instancing multiplies vertices and triangles, not draw calls.
    let scene_stats = |sc: &Value| {
        let (mut verts, mut tris, mut draws) = (0u64, 0u64, 0u64);
        let mut seen = vec![false; nodes.len()];
        let mut stack: Vec<usize> = arr(sc, "nodes")
            .iter()
            .filter_map(Value::as_u64)
            .map(|i| i as usize)
            .collect();
        while let Some(i) = stack.pop() {
            let Some(node) = nodes
                .get(i)
                .filter(|_| !std::mem::replace(&mut seen[i], true))
            else {
                continue;
            };
            if let Some(&(v, t, p)) = u(node, "mesh").and_then(|m| mesh_stats.get(m as usize)) {
                let inst = node
                    .pointer("/extensions/EXT_mesh_gpu_instancing/attributes")
                    .and_then(Value::as_object)
                    .and_then(|a| a.values().next())
                    .map_or(1, |x| count(Some(x)));
                verts = verts.saturating_add(v.saturating_mul(inst));
                tris = tris.saturating_add(t.saturating_mul(inst));
                draws = draws.saturating_add(p);
            }
            stack.extend(
                arr(node, "children")
                    .iter()
                    .filter_map(Value::as_u64)
                    .map(|c| c as usize),
            );
        }
        (verts, tris, draws)
    };
    let scenes: Vec<Value> = arr(j, "scenes")
        .iter()
        .map(|sc| {
            let (v, t, d) = scene_stats(sc);
            json!({ "name": name(sc), "roots": arr(sc, "nodes").len(), "vertices": v, "triangles": t, "draw_calls": d })
        })
        .collect();

    let materials: Vec<Value> = arr(j, "materials")
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let uses = arr(j, "meshes")
                .iter()
                .flat_map(|me| arr(me, "primitives"))
                .filter(|p| u(p, "material") == Some(i as u64))
                .count();
            json!({
                "name": name(m),
                "alpha_mode": m.get("alphaMode").and_then(Value::as_str).unwrap_or("OPAQUE"),
                "double_sided": m.get("doubleSided").and_then(Value::as_bool).unwrap_or(false),
                "textures": texture_refs(m).len(),
                "instances": uses,
            })
        })
        .collect();

    let textures = arr(j, "textures");
    let (mut tex_bytes, mut gpu_bytes) = (0u64, 0u64);
    let images: Vec<Value> = arr(j, "images")
        .iter()
        .enumerate()
        .map(|(i, img)| {
            let (mut slots, mut mats) = (BTreeSet::new(), BTreeSet::new());
            for (mi, m) in arr(j, "materials").iter().enumerate() {
                for (path, t) in texture_refs(m) {
                    let t = t.as_u64().and_then(|t| textures.get(t as usize));
                    if t.is_some_and(|t| {
                        texture_sources(t)
                            .iter()
                            .any(|(_, x)| x.as_u64() == Some(i as u64))
                    }) {
                        slots.insert(path.rsplit('/').next().unwrap_or_default().to_string());
                        mats.insert(mi);
                    }
                }
            }
            let (data, preview) = g.image(img);
            let len = data.as_ref().map_or(0, |d| d.len() as u64);
            let info = data.as_deref().and_then(image::info);
            tex_bytes += len;
            gpu_bytes = gpu_bytes.saturating_add(info.as_ref().map_or(0, |i| i.gpu_bytes));
            let uri = s(img, "uri");
            json!({
                "name": name(img),
                "uri": if uri.starts_with("data:") { "" } else { uri },
                "mime": info.as_ref().map_or(s(img, "mimeType"), |i| i.mime),
                "width": info.as_ref().map(|i| i.width),
                "height": info.as_ref().map(|i| i.height),
                "bytes": len,
                "gpu_bytes": info.as_ref().map(|i| i.gpu_bytes),
                "slots": slots,
                "instances": mats.len(),
                "preview": preview,
            })
        })
        .collect();

    let animations: Vec<Value> = arr(j, "animations")
        .iter()
        .map(|an| {
            let samplers = arr(an, "samplers");
            let inputs = || samplers.iter().filter_map(|sm| accessor(sm.get("input")));
            let used: BTreeSet<u64> = samplers.iter().flat_map(|sm| [u(sm, "input"), u(sm, "output")]).flatten().collect();
            json!({
                "name": name(an),
                "channels": arr(an, "channels").len(),
                "samplers": samplers.len(),
                "keyframes": inputs().map(|a| u(a, "count").unwrap_or(0)).sum::<u64>(),
                "duration": inputs().filter_map(|a| a.pointer("/max/0")?.as_f64()).fold(0.0, f64::max),
                "bytes": used.iter().map(bytes).sum::<u64>(),
            })
        })
        .collect();

    let skins: Vec<Value> = arr(j, "skins")
        .iter()
        .map(|sk| json!({ "name": name(sk), "joints": arr(sk, "joints").len() }))
        .collect();
    let node_list: Vec<Value> = nodes
        .iter()
        .map(|n| json!({ "name": name(n), "mesh": u(n, "mesh"), "skin": u(n, "skin"), "camera": u(n, "camera"), "children": arr(n, "children").len() }))
        .collect();

    let default = arr(j, "scenes")
        .get(u(j, "scene").unwrap_or(0) as usize)
        .map_or((0, 0, 0), scene_stats);
    let len = |k: &str| arr(j, k).len();
    json!({
        "valid": is.errors.is_empty(),
        "errors": is.errors,
        "warnings": is.warnings,
        "asset": { "version": j.pointer("/asset/version"), "generator": j.pointer("/asset/generator") },
        "extensions": { "used": j.get("extensionsUsed").unwrap_or(&json!([])), "required": j.get("extensionsRequired").unwrap_or(&json!([])) },
        "summary": {
            "file_bytes": file_bytes,
            "scenes": len("scenes"),
            "nodes": len("nodes"),
            "meshes": len("meshes"),
            "primitives": mesh_stats.iter().map(|m| m.2).sum::<u64>(),
            "materials": len("materials"),
            "textures": len("textures"),
            "images": len("images"),
            "animations": len("animations"),
            "skins": len("skins"),
            "cameras": len("cameras"),
            "accessors": len("accessors"),
            "vertices": default.0,
            "triangles": default.1,
            "draw_calls": default.2,
            "upload_vertices": positions.iter().map(|&p| acc.get(p as usize).and_then(|a| u(a, "count")).unwrap_or(0)).sum::<u64>(),
            "texture_bytes": tex_bytes,
            "texture_gpu_bytes": gpu_bytes,
            "texture_gpu_note": image::GPU_NOTE,
        },
        "scenes": scenes,
        "nodes": node_list,
        "meshes": meshes,
        "materials": materials,
        "textures": images,
        "animations": animations,
        "skins": skins,
    })
}
