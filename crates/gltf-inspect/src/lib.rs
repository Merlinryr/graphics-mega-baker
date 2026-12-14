//! Inspects a glTF/GLB: inventory, counts, sizes, extensions and structural checks.
//! A malformed file yields a report with errors, never a failure or a panic.
mod check;
mod image;
mod inspect;
pub use inspect::texture_refs;

use std::{
    borrow::Cow,
    fs,
    path::{Path, PathBuf},
};

use serde_json::{Value, json};

#[derive(Default)]
pub struct Issues {
    pub errors: Vec<Value>,
    pub warnings: Vec<Value>,
}

impl Issues {
    pub fn error(&mut self, path: impl Into<String>, message: impl Into<String>) {
        self.errors
            .push(json!({ "path": path.into(), "message": message.into() }));
    }
    pub fn warn(&mut self, path: impl Into<String>, message: impl Into<String>) {
        self.warnings
            .push(json!({ "path": path.into(), "message": message.into() }));
    }
}

#[derive(Default)]
pub struct Gltf<'a> {
    pub json: Value,
    pub buffers: Vec<Option<Cow<'a, [u8]>>>,
    /// Input-file offset of the GLB BIN chunk, so the UI can slice embedded images.
    pub bin_offset: Option<usize>,
    pub dir: PathBuf,
}

pub fn arr<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

pub fn u(v: &Value, k: &str) -> Option<u64> {
    v.get(k)?.as_u64()
}

pub fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

pub(crate) fn elem_size(a: &Value) -> Option<u64> {
    let c = match u(a, "componentType")? {
        5120 | 5121 => 1,
        5122 | 5123 => 2,
        5125 | 5126 => 4,
        _ => return None,
    };
    let n = match s(a, "type") {
        "SCALAR" => 1,
        "VEC2" => 2,
        "VEC3" => 3,
        "VEC4" | "MAT2" => 4,
        "MAT3" => 9,
        "MAT4" => 16,
        _ => return None,
    };
    Some(c * n)
}

/// The JSON chunk and the BIN chunk with its file offset.
type Chunks<'a> = (&'a [u8], Option<(usize, &'a [u8])>);

fn glb(b: &[u8]) -> Result<Chunks<'_>, &'static str> {
    let le = |o: usize| {
        b.get(o..o + 4)
            .map(|x| u32::from_le_bytes(x.try_into().unwrap()) as usize)
    };
    if le(4) != Some(2) {
        return Err("GLB version is not 2");
    }
    let (mut o, mut json, mut bin) = (12, None, None);
    while let (Some(len), Some(kind)) = (le(o), le(o + 4)) {
        let data = b
            .get(o + 8..(o + 8).saturating_add(len))
            .ok_or("GLB chunk runs past the end of the file")?;
        match kind {
            0x4E4F534A if json.is_none() => json = Some(data),
            0x004E4942 if bin.is_none() => bin = Some((o + 8, data)),
            _ => {}
        }
        o += 8 + len;
    }
    Ok((json.ok_or("GLB has no JSON chunk")?, bin))
}

fn base64(s: &str) -> Option<Vec<u8>> {
    let (mut out, mut acc, mut bits) = (Vec::with_capacity(s.len() / 4 * 3), 0u32, 0);
    for c in s.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=') {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return None,
        };
        acc = (acc << 6 | v as u32) & 0xFFFFFF;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Some(out)
}

fn data_uri(uri: &str) -> Option<Vec<u8>> {
    base64(uri.strip_prefix("data:")?.split_once(";base64,")?.1)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let (mut out, mut i) = (Vec::with_capacity(b.len()), 0);
    while i < b.len() {
        match (
            b[i],
            b.get(i + 1..i + 3)
                .and_then(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok()),
        ) {
            (b'%', Some(x)) => (out.push(x), i += 3),
            (c, _) => (out.push(c), i += 1),
        };
    }
    String::from_utf8_lossy(&out).into_owned()
}

impl<'a> Gltf<'a> {
    pub fn load(bytes: &'a [u8], dir: &Path, is: &mut Issues) -> Self {
        let (text, bin) = if bytes.starts_with(b"glTF") {
            match glb(bytes) {
                Ok(x) => x,
                Err(e) => {
                    is.error("", e);
                    return Self::default();
                }
            }
        } else {
            (bytes, None)
        };
        let json = match serde_json::from_slice::<Value>(text) {
            Ok(v) if v.is_object() => v,
            Ok(_) => {
                is.error("", "the glTF root is not a JSON object");
                return Self::default();
            }
            Err(e) => {
                is.error("", format!("invalid JSON: {e}"));
                return Self::default();
            }
        };
        let buffers = arr(&json, "buffers")
            .iter()
            .enumerate()
            .map(|(i, b)| match b.get("uri").and_then(Value::as_str) {
                None => bin.filter(|_| i == 0).map(|(_, d)| Cow::Borrowed(d)),
                Some(u) if u.starts_with("data:") => data_uri(u).map(Cow::Owned),
                Some(u) => fs::read(dir.join(percent_decode(u))).ok().map(Cow::Owned),
            })
            .collect();
        let glb_buffer = arr(&json, "buffers")
            .first()
            .is_some_and(|b| b.get("uri").is_none());
        let bin_offset = bin.filter(|_| glb_buffer).map(|(o, _)| o);
        Self {
            json,
            buffers,
            bin_offset,
            dir: dir.into(),
        }
    }

    /// Bytes of a buffer view, plus its offset in the input file when it lives in the GLB BIN chunk.
    pub fn view(&self, bv: u64) -> Option<(&[u8], Option<usize>)> {
        let v = arr(&self.json, "bufferViews").get(bv as usize)?;
        let b = u(v, "buffer")? as usize;
        let off = u(v, "byteOffset").unwrap_or(0) as usize;
        let data = self
            .buffers
            .get(b)?
            .as_deref()?
            .get(off..off.checked_add(u(v, "byteLength")? as usize)?)?;
        Some((data, self.bin_offset.filter(|_| b == 0).map(|o| o + off)))
    }

    /// An image's bytes and where the UI can find them for a preview.
    pub fn image(&self, img: &Value) -> (Option<Cow<'_, [u8]>>, Value) {
        if let Some(bv) = u(img, "bufferView") {
            return match self.view(bv) {
                Some((d, at)) => (
                    Some(Cow::Borrowed(d)),
                    at.map_or(Value::Null, |o| json!({ "offset": o, "length": d.len() })),
                ),
                None => (None, Value::Null),
            };
        }
        match img.get("uri").and_then(Value::as_str) {
            // shortcut: data-URI images get no preview, pass their bytes to the UI if that matters.
            Some(u) if u.starts_with("data:") => (data_uri(u).map(Cow::Owned), Value::Null),
            Some(u) => (
                fs::read(self.dir.join(percent_decode(u)))
                    .ok()
                    .map(Cow::Owned),
                json!({ "uri": u }),
            ),
            None => (None, Value::Null),
        }
    }
}

/// Report for a glTF (JSON) or GLB file's bytes; `dir` resolves external resources.
pub fn inspect(bytes: &[u8], dir: &Path) -> Value {
    let mut is = Issues::default();
    let g = Gltf::load(bytes, dir, &mut is);
    check::run(&g, &mut is);
    inspect::run(&g, bytes.len(), is)
}

#[cfg(test)]
mod tests;
