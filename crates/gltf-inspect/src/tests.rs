use super::*;

fn pack(json: &Value, bin: &[u8]) -> Vec<u8> {
    let pad = |mut v: Vec<u8>, b: u8| {
        v.resize(v.len().next_multiple_of(4), b);
        v
    };
    let (j, b) = (
        pad(serde_json::to_vec(json).unwrap(), b' '),
        pad(bin.to_vec(), 0),
    );
    let mut out = b"glTF".to_vec();
    for x in [2, 12 + 8 + j.len() + 8 + b.len()] {
        out.extend((x as u32).to_le_bytes());
    }
    for (kind, data) in [(0x4E4F534Au32, &j), (0x004E4942, &b)] {
        out.extend((data.len() as u32).to_le_bytes());
        out.extend(kind.to_le_bytes());
        out.extend(data);
    }
    out
}

/// One indexed triangle drawn by two nodes, with a 4x4 PNG base color texture.
fn triangle() -> Vec<u8> {
    let mut bin = vec![0u8; 36]; // 3 positions
    bin.extend([0, 0, 1, 0, 2, 0, 0, 0]); // 3 u16 indices + pad
    let png_at = bin.len();
    bin.extend(b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR\0\0\0\x04\0\0\0\x04\x08\x06\0\0\0\0\0\0\0");
    let json = json!({
        "asset": { "version": "2.0" },
        "scene": 0,
        "scenes": [{ "nodes": [0, 1] }],
        "nodes": [{ "mesh": 0 }, { "mesh": 0 }],
        "meshes": [{ "primitives": [{ "attributes": { "POSITION": 0 }, "indices": 1, "material": 0 }] }],
        "materials": [{ "pbrMetallicRoughness": { "baseColorTexture": { "index": 0 } } }],
        "textures": [{ "source": 0 }],
        "images": [{ "bufferView": 2, "mimeType": "image/png" }],
        "accessors": [
            { "bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0, 0, 0], "max": [1, 1, 0] },
            { "bufferView": 1, "componentType": 5123, "count": 3, "type": "SCALAR" },
        ],
        "bufferViews": [
            { "buffer": 0, "byteLength": 36 },
            { "buffer": 0, "byteOffset": 36, "byteLength": 6 },
            { "buffer": 0, "byteOffset": png_at, "byteLength": bin.len() - png_at },
        ],
        "buffers": [{ "byteLength": bin.len() }],
    });
    pack(&json, &bin)
}

fn report(bytes: &[u8]) -> Value {
    inspect(bytes, Path::new("."))
}

#[test]
fn counts_a_valid_glb() {
    let bytes = triangle();
    let r = report(&bytes);
    assert_eq!(r["errors"], json!([]), "{r:#}");
    assert_eq!(r["valid"], true);
    let s = &r["summary"];
    assert_eq!(
        (
            &s["vertices"],
            &s["triangles"],
            &s["draw_calls"],
            &s["upload_vertices"]
        ),
        (&json!(6), &json!(2), &json!(2), &json!(3))
    );
    assert_eq!(r["meshes"][0]["bytes"], 3 * 12 + 3 * 2);
    assert_eq!(r["meshes"][0]["instances"], 2);
    let t = &r["textures"][0];
    assert_eq!(
        (&t["width"], &t["height"], &t["gpu_bytes"]),
        (&json!(4), &json!(4), &json!(64 + 16 + 4))
    );
    assert_eq!(t["slots"], json!(["baseColorTexture"]));
    let at = t["preview"]["offset"].as_u64().unwrap() as usize;
    assert!(bytes[at..].starts_with(b"\x89PNG"));
}

#[test]
fn every_truncation_reports_instead_of_failing() {
    let bytes = triangle();
    for n in 0..bytes.len() {
        let r = report(&bytes[..n]);
        assert_eq!(r["valid"], false, "truncated at {n}");
    }
}

#[test]
fn malformed_references_and_cycles_are_errors() {
    let json = json!({
        "asset": { "version": "2.0" },
        "scene": 3,
        "scenes": [{ "nodes": [0, 9] }],
        "nodes": [{ "mesh": 5 }, { "children": [2] }, { "children": [1] }],
        "meshes": [{ "primitives": [{ "attributes": { "POSITION": 7 }, "mode": 9 }] }],
        "accessors": [{ "componentType": 1, "count": 0, "type": "VEC9" }],
        "extensionsRequired": ["KHR_draco_mesh_compression"],
    });
    let r = report(&serde_json::to_vec(&json).unwrap());
    let paths: Vec<&str> = r["errors"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["path"].as_str().unwrap())
        .collect();
    for p in [
        "/scene",
        "/scenes/0/nodes/1",
        "/nodes/0/mesh",
        "/nodes/1",
        "/nodes/2",
        "/meshes/0/primitives/0/attributes/POSITION",
        "/meshes/0/primitives/0/mode",
        "/accessors/0",
        "/extensionsRequired/0",
    ] {
        assert!(paths.contains(&p), "missing {p} in {paths:?}");
    }
    assert_eq!(r["summary"]["vertices"], 0);
    assert_eq!(report(b"{ not json")["errors"][0]["path"], "");
}

#[test]
fn ktx2_gpu_size_uses_level_index() {
    let mut k = b"\xABKTX 20\xBB\r\n\x1A\n".to_vec();
    k.resize(80 + 2 * 24, 0);
    k[20..24].copy_from_slice(&8u32.to_le_bytes());
    k[24..28].copy_from_slice(&8u32.to_le_bytes());
    k[40..44].copy_from_slice(&2u32.to_le_bytes());
    k[80 + 16..80 + 24].copy_from_slice(&100u64.to_le_bytes()); // level 0 stored size; level 1 falls back to blocks
    let i = image::info(&k).unwrap();
    assert_eq!((i.width, i.height, i.gpu_bytes), (8, 8, 100 + 16));
}
