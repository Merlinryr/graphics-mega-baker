//! Structural checks: a subset of the Khronos glTF-Validator (references, bounds, required fields, node graph).
use serde_json::Value;

use crate::{
    Gltf, Issues, arr, elem_size,
    inspect::{texture_refs, texture_sources},
    s, u,
};

/// Checks that `x` indexes into `coll`; returns the index if it does.
fn index(is: &mut Issues, j: &Value, x: &Value, coll: &str, path: String) -> Option<usize> {
    match x.as_u64().filter(|&i| (i as usize) < arr(j, coll).len()) {
        Some(i) => Some(i as usize),
        None => {
            is.error(path, format!("{x} is not a valid index into {coll}"));
            None
        }
    }
}

fn field(
    is: &mut Issues,
    j: &Value,
    v: &Value,
    key: &str,
    coll: &str,
    path: &str,
) -> Option<usize> {
    index(is, j, v.get(key)?, coll, format!("{path}/{key}"))
}

fn list(is: &mut Issues, j: &Value, v: &Value, key: &str, coll: &str, path: &str) -> Vec<usize> {
    arr(v, key)
        .iter()
        .enumerate()
        .filter_map(|(i, x)| index(is, j, x, coll, format!("{path}/{key}/{i}")))
        .collect()
}

pub fn run(g: &Gltf, is: &mut Issues) {
    let j = &g.json;
    if !j.is_object() {
        return;
    }
    if !j
        .pointer("/asset/version")
        .and_then(Value::as_str)
        .is_some_and(|v| v.starts_with("2."))
    {
        is.error("/asset/version", "asset.version must be 2.x");
    }
    let used_ext: Vec<&str> = arr(j, "extensionsUsed")
        .iter()
        .filter_map(Value::as_str)
        .collect();
    for (i, e) in arr(j, "extensionsRequired").iter().enumerate() {
        if !e.as_str().is_some_and(|e| used_ext.contains(&e)) {
            is.error(
                format!("/extensionsRequired/{i}"),
                format!("{e} is required but not in extensionsUsed"),
            );
        }
    }
    field(is, j, j, "scene", "scenes", "");

    let n = arr(j, "nodes").len();
    let mut parents = vec![0u32; n];
    for (i, sc) in arr(j, "scenes").iter().enumerate() {
        list(is, j, sc, "nodes", "nodes", &format!("/scenes/{i}"));
    }
    let mut used = [
        arr(j, "meshes").len(),
        arr(j, "materials").len(),
        arr(j, "textures").len(),
        arr(j, "images").len(),
    ]
    .map(|n| vec![false; n]);
    for (i, node) in arr(j, "nodes").iter().enumerate() {
        let p = format!("/nodes/{i}");
        for c in list(is, j, node, "children", "nodes", &p) {
            parents[c] += 1;
            if parents[c] == 2 {
                is.error(format!("/nodes/{c}"), "node has more than one parent");
            }
        }
        if let Some(m) = field(is, j, node, "mesh", "meshes", &p) {
            used[0][m] = true;
        }
        field(is, j, node, "skin", "skins", &p);
        field(is, j, node, "camera", "cameras", &p);
    }
    // Nodes unreachable from any parentless node sit on a cycle.
    let mut seen = vec![false; n];
    let mut stack: Vec<usize> = (0..n).filter(|&i| parents[i] == 0).collect();
    while let Some(i) = stack.pop() {
        if !std::mem::replace(&mut seen[i], true) {
            stack.extend(
                arr(&j["nodes"][i], "children")
                    .iter()
                    .filter_map(Value::as_u64)
                    .map(|c| c as usize)
                    .filter(|&c| c < n),
            );
        }
    }
    for i in (0..n).filter(|&i| !seen[i]) {
        is.error(format!("/nodes/{i}"), "node is part of a cycle");
    }
    for (i, _) in arr(j, "nodes")
        .iter()
        .enumerate()
        .filter(|(i, n)| parents[*i] > 0 && n.get("skin").is_some() && n.get("mesh").is_some())
    {
        is.warn(
            format!("/nodes/{i}"),
            "skinned mesh is not on a root node; its parent transforms are ignored",
        );
    }
    for (i, sc) in arr(j, "scenes").iter().enumerate() {
        for r in arr(sc, "nodes")
            .iter()
            .filter_map(Value::as_u64)
            .filter(|&r| (r as usize) < n && parents[r as usize] > 0)
        {
            is.error(
                format!("/scenes/{i}/nodes"),
                format!("root node {r} has a parent"),
            );
        }
    }

    for (i, mesh) in arr(j, "meshes").iter().enumerate() {
        if arr(mesh, "primitives").is_empty() {
            is.error(format!("/meshes/{i}/primitives"), "mesh has no primitives");
        }
        for (k, prim) in arr(mesh, "primitives").iter().enumerate() {
            let p = format!("/meshes/{i}/primitives/{k}");
            let mut counts = vec![];
            for (name, x) in prim
                .get("attributes")
                .and_then(Value::as_object)
                .into_iter()
                .flatten()
            {
                if let Some(a) = index(is, j, x, "accessors", format!("{p}/attributes/{name}")) {
                    counts.push(u(&j["accessors"][a], "count"));
                }
            }
            if counts.windows(2).any(|w| w[0] != w[1]) {
                is.error(
                    format!("{p}/attributes"),
                    "attributes have different counts",
                );
            }
            field(is, j, prim, "indices", "accessors", &p);
            if let Some(m) = field(is, j, prim, "material", "materials", &p) {
                used[1][m] = true;
                if j["materials"][m].get("normalTexture").is_some()
                    && prim.pointer("/attributes/TANGENT").is_none()
                {
                    is.warn(
                        format!("{p}/material"),
                        "normal map without TANGENT: tangents will be generated at runtime",
                    );
                }
            }
            if u(prim, "mode").is_some_and(|m| m > 6) {
                is.error(format!("{p}/mode"), "mode must be 0 to 6");
            }
            for (t, target) in arr(prim, "targets").iter().enumerate() {
                for (name, x) in target.as_object().into_iter().flatten() {
                    index(is, j, x, "accessors", format!("{p}/targets/{t}/{name}"));
                }
            }
        }
    }
    for (i, m) in arr(j, "materials").iter().enumerate() {
        for (slot, t) in texture_refs(m) {
            if let Some(t) = index(is, j, t, "textures", format!("/materials/{i}/{slot}/index")) {
                used[2][t] = true;
            }
        }
    }
    for (i, t) in arr(j, "textures").iter().enumerate() {
        let p = format!("/textures/{i}");
        for (key, x) in texture_sources(t) {
            if let Some(img) = index(is, j, x, "images", format!("{p}/{key}")) {
                used[3][img] = true;
            }
        }
        field(is, j, t, "sampler", "samplers", &p);
    }
    for (i, img) in arr(j, "images").iter().enumerate() {
        let p = format!("/images/{i}");
        match (
            img.get("uri"),
            field(is, j, img, "bufferView", "bufferViews", &p),
        ) {
            (None, None) if img.get("bufferView").is_none() => {
                is.error(p, "image needs a uri or a bufferView")
            }
            (None, Some(_)) if img.get("mimeType").is_none() => {
                is.error(p, "image with a bufferView needs a mimeType")
            }
            (Some(_), Some(_)) => is.error(p, "image has both a uri and a bufferView"),
            _ => {}
        }
    }

    for (i, a) in arr(j, "accessors").iter().enumerate() {
        let p = format!("/accessors/{i}");
        let Some(size) = elem_size(a) else {
            is.error(
                &p,
                format!(
                    "invalid componentType {} or type {}",
                    a["componentType"], a["type"]
                ),
            );
            continue;
        };
        let count = u(a, "count").unwrap_or(0);
        if count == 0 {
            is.error(format!("{p}/count"), "count must be at least 1");
        }
        let Some(bv) = field(is, j, a, "bufferView", "bufferViews", &p) else {
            continue;
        };
        let view = &j["bufferViews"][bv];
        let stride = u(view, "byteStride").unwrap_or(size);
        let end = u(a, "byteOffset")
            .unwrap_or(0)
            .saturating_add(stride.saturating_mul(count.saturating_sub(1)))
            .saturating_add(size);
        if end > u(view, "byteLength").unwrap_or(0) {
            is.error(
                &p,
                format!(
                    "accessor needs {end} bytes but bufferView {bv} has {}",
                    u(view, "byteLength").unwrap_or(0)
                ),
            );
        }
    }
    for (i, v) in arr(j, "bufferViews").iter().enumerate() {
        let p = format!("/bufferViews/{i}");
        let Some(b) = field(is, j, v, "buffer", "buffers", &p) else {
            is.error(p, "bufferView needs a buffer");
            continue;
        };
        let end = u(v, "byteOffset")
            .unwrap_or(0)
            .saturating_add(u(v, "byteLength").unwrap_or(0));
        let cap = u(&j["buffers"][b], "byteLength").unwrap_or(0);
        if end > cap {
            is.error(
                &p,
                format!("bufferView ends at byte {end} but buffer {b} has {cap}"),
            );
        }
    }
    for (i, b) in arr(j, "buffers").iter().enumerate() {
        let p = format!("/buffers/{i}");
        let want = u(b, "byteLength").unwrap_or(0);
        // EXT_meshopt_compression fallback buffers are allowed to hold no data.
        let fallback =
            b.pointer("/extensions/EXT_meshopt_compression/fallback") == Some(&Value::Bool(true));
        match g.buffers.get(i).and_then(Option::as_deref) {
            None if !fallback => is.error(
                &p,
                format!(
                    "buffer data could not be loaded{}",
                    b.get("uri").map_or(String::new(), |u| format!(" from {u}"))
                ),
            ),
            Some(d) if (d.len() as u64) < want => is.error(
                &p,
                format!("buffer has {} bytes, byteLength says {want}", d.len()),
            ),
            _ => {}
        }
    }

    for (i, an) in arr(j, "animations").iter().enumerate() {
        let p = format!("/animations/{i}");
        let samplers = arr(an, "samplers").len();
        for (c, ch) in arr(an, "channels").iter().enumerate() {
            if !u(ch, "sampler").is_some_and(|x| (x as usize) < samplers) {
                is.error(format!("{p}/channels/{c}/sampler"), "invalid sampler index");
            }
            let t = ch.get("target").unwrap_or(&Value::Null);
            field(
                is,
                j,
                t,
                "node",
                "nodes",
                &format!("{p}/channels/{c}/target"),
            );
            if !["translation", "rotation", "scale", "weights", "pointer"].contains(&s(t, "path")) {
                is.error(
                    format!("{p}/channels/{c}/target/path"),
                    format!("invalid path {}", t["path"]),
                );
            }
        }
        for (k, sm) in arr(an, "samplers").iter().enumerate() {
            let sp = format!("{p}/samplers/{k}");
            for key in ["input", "output"] {
                if field(is, j, sm, key, "accessors", &sp).is_none() && sm.get(key).is_none() {
                    is.error(
                        format!("{sp}/{key}"),
                        format!("sampler needs an {key} accessor"),
                    );
                }
            }
        }
    }
    for (i, sk) in arr(j, "skins").iter().enumerate() {
        let p = format!("/skins/{i}");
        list(is, j, sk, "joints", "nodes", &p);
        field(is, j, sk, "skeleton", "nodes", &p);
        field(is, j, sk, "inverseBindMatrices", "accessors", &p);
    }

    for ((coll, what), used) in [
        ("meshes", "mesh"),
        ("materials", "material"),
        ("textures", "texture"),
        ("images", "image"),
    ]
    .iter()
    .zip(&used)
    {
        for i in (0..used.len()).filter(|&i| !used[i]) {
            is.warn(format!("/{coll}/{i}"), format!("{what} is not used"));
        }
    }
}
