//! glTF/GLB → GLB whose textures are KTX2 (KHR_texture_basisu). Kind comes from the material slot.
use std::{collections::BTreeMap, fs, path::Path};

use anyhow::{Context, Result, bail};
use baker_core::Ctx;
use gltf_inspect::{Gltf, Issues, arr, texture_refs, u};
use serde_json::{Value, json};

use crate::{
    Options, Resize, convert,
    encode::Kind,
    ratio,
};

pub(crate) const EXT: &str = "KHR_texture_basisu";

/// Color, normal or data, from a material slot path such as `pbrMetallicRoughness/baseColorTexture`.
pub(crate) fn slot_kind(path: &str) -> Kind {
    match path.rsplit('/').next().unwrap_or("") {
        "baseColorTexture" | "emissiveTexture" | "diffuseTexture" | "specularGlossinessTexture" | "specularColorTexture" | "sheenColorTexture" => Kind::Color,
        "normalTexture" | "clearcoatNormalTexture" => Kind::Normal,
        _ => Kind::Linear,
    }
}

pub(crate) fn open<'a>(src: &'a [u8], input: &Path) -> Result<Gltf<'a>> {
    let mut is = Issues::default();
    let g = Gltf::load(src, input.parent().unwrap_or(Path::new(".")), &mut is);
    if let Some(e) = is.errors.first() {
        bail!("cannot read glTF: {}", e["message"]);
    }
    if arr(&g.json, "extensionsUsed").iter().any(|x| x == "EXT_meshopt_compression") {
        bail!("EXT_meshopt_compression files are not supported yet; convert before compressing");
    }
    Ok(g)
}

/// The kind each image is used as: color wins over normal over linear when an image fills several slots.
fn kinds(json: &Value) -> BTreeMap<u64, Kind> {
    let mut out = BTreeMap::new();
    for m in arr(json, "materials") {
        for (path, tex) in texture_refs(m) {
            let kind = slot_kind(&path);
            let Some(img) = tex.as_u64().and_then(|t| arr(json, "textures").get(t as usize)).and_then(|t| u(t, "source")) else { continue };
            let rank = |k: &Kind| [Kind::Color, Kind::Normal, Kind::Linear].iter().position(|x| x == k);
            let e = out.entry(img).or_insert(kind);
            if rank(&kind) < rank(e) {
                *e = kind;
            }
        }
    }
    out
}

pub fn run(input: &Path, o: &Options, out: &Path, ctx: &Ctx) -> Result<Value> {
    let src = fs::read(input)?;
    let g = open(&src, input)?;
    let kinds = kinds(&g.json);
    // Textures already in KTX2 have no core `source` and are left alone.
    let todo: Vec<u64> = arr(&g.json, "textures").iter().filter_map(|t| u(t, "source")).collect::<std::collections::BTreeSet<_>>().into_iter().collect();

    let mut images: BTreeMap<u64, Vec<u8>> = BTreeMap::new();
    let mut report = vec![];
    for (n, &i) in todo.iter().enumerate() {
        ctx.step(n as f32 / todo.len().max(1) as f32)?;
        let img = &arr(&g.json, "images")[i as usize];
        let (bytes, _) = g.image(img);
        let bytes = bytes.with_context(|| format!("image {i} has no data"))?;
        let kind = kinds.get(&i).copied().unwrap_or(Kind::Color);
        // KHR_texture_basisu needs multiple-of-4 sizes.
        let resize = if o.resize == Resize::Keep { Resize::MultipleOf4 } else { o.resize };
        let decoded = image::load_from_memory(&bytes).with_context(|| format!("cannot decode image {i}"))?;
        let (ktx, (w, h), _) = convert(decoded, o, kind, resize)?;
        report.push(json!({ "image": i, "name": img["name"].as_str().or(img["uri"].as_str()).unwrap_or(""), "kind": kind, "width": w, "height": h,
                            "source_bytes": bytes.len(), "bytes": ktx.len(), "ratio": ratio(bytes.len(), ktx.len()) }));
        images.insert(i, ktx);
    }

    // Images in the BIN keep their view, now holding the KTX2; the others get a new view.
    let by_view: BTreeMap<u64, Vec<u8>> = images.iter().filter_map(|(i, k)| Some((u(&arr(&g.json, "images")[*i as usize], "bufferView")?, k.clone()))).collect();
    let mut o = Out::new(&g, &by_view)?;
    for (&i, k) in &images {
        if o.j["images"][i as usize].get("bufferView").is_none() {
            let v = o.push_view(k);
            let img = o.j["images"][i as usize].as_object_mut().unwrap();
            img.remove("uri");
            img.insert("bufferView".into(), json!(v));
        }
        o.j["images"][i as usize]["mimeType"] = json!("image/ktx2");
    }
    for t in o.j["textures"].as_array_mut().into_iter().flatten() {
        if let Some(s) = t.as_object_mut().and_then(|t| t.remove("source")) {
            t["extensions"][EXT] = json!({ "source": s });
        }
    }
    if !images.is_empty() {
        o.require(EXT);
    }

    let file = format!("{}.glb", input.file_stem().unwrap_or_default().to_string_lossy());
    let glb = o.glb()?;
    fs::write(out.join(&file), &glb)?;
    ctx.step(1.0)?;
    Ok(json!({ "mode": "gltf", "file": file, "source_bytes": src.len(), "bytes": glb.len(), "ratio": ratio(src.len(), glb.len()), "images": report }))
}

/// The output glTF: its JSON and one BIN that every buffer view now points into.
pub(crate) struct Out {
    pub j: Value,
    pub bin: Vec<u8>,
}

impl Out {
    /// Copies every view's bytes (or its replacement) into one 4-aligned BIN.
    pub fn new(g: &Gltf, replace: &BTreeMap<u64, Vec<u8>>) -> Result<Self> {
        let mut o = Out { j: g.json.clone(), bin: vec![] };
        if !o.j["bufferViews"].is_array() {
            o.j["bufferViews"] = json!([]);
        }
        let n = o.j["bufferViews"].as_array().unwrap().len();
        for v in 0..n as u64 {
            let data = match replace.get(&v) {
                Some(k) => k.as_slice(),
                None => g.view(v).with_context(|| format!("bufferView {v} has no data"))?.0,
            };
            let off = o.push(data);
            let view = &mut o.j["bufferViews"][v as usize];
            view["byteOffset"] = json!(off);
            view["byteLength"] = json!(data.len());
            view["buffer"] = json!(0);
        }
        Ok(o)
    }

    fn push(&mut self, data: &[u8]) -> usize {
        self.bin.resize(self.bin.len().div_ceil(4) * 4, 0);
        let off = self.bin.len();
        self.bin.extend_from_slice(data);
        off
    }

    /// Appends a buffer view; returns its index.
    pub fn push_view(&mut self, data: &[u8]) -> usize {
        let off = self.push(data);
        let views = self.j["bufferViews"].as_array_mut().unwrap();
        views.push(json!({ "buffer": 0, "byteOffset": off, "byteLength": data.len() }));
        views.len() - 1
    }

    /// Appends to a top-level array; returns the index.
    pub fn add(&mut self, key: &str, v: Value) -> usize {
        if !self.j[key].is_array() {
            self.j[key] = json!([]);
        }
        let a = self.j[key].as_array_mut().unwrap();
        a.push(v);
        a.len() - 1
    }

    pub fn require(&mut self, ext: &str) {
        for key in ["extensionsUsed", "extensionsRequired"] {
            let list = self.j[key].as_array().cloned().unwrap_or_default();
            if !list.iter().any(|x| x == ext) {
                self.j[key] = json!([list, vec![json!(ext)]].concat());
            }
        }
    }

    pub fn glb(mut self) -> Result<Vec<u8>> {
        self.bin.resize(self.bin.len().div_ceil(4) * 4, 0);
        self.j["buffers"] = if self.bin.is_empty() { json!([]) } else { json!([{ "byteLength": self.bin.len() }]) };
        write_glb(&self.j, &self.bin)
    }
}

fn write_glb(json: &Value, bin: &[u8]) -> Result<Vec<u8>> {
    let mut text = serde_json::to_vec(json)?;
    text.resize(text.len().div_ceil(4) * 4, b' ');
    let total = 12 + 8 + text.len() + if bin.is_empty() { 0 } else { 8 + bin.len() };
    let mut out = Vec::with_capacity(total);
    for v in [0x46546C67u32, 2, total as u32, text.len() as u32, 0x4E4F534A] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&text);
    if !bin.is_empty() {
        out.extend_from_slice(&(bin.len() as u32).to_le_bytes());
        out.extend_from_slice(&0x004E4942u32.to_le_bytes());
        out.extend_from_slice(bin);
    }
    Ok(out)
}
