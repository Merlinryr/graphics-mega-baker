//! Folder → mirrored folder of KTX2, in parallel, skipping files unchanged since the last run.
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};

use anyhow::{Result, bail};
use baker_core::{Cancelled, Ctx};
use rayon::prelude::*;
use serde_json::{Value, json};

use crate::{IMAGES, Options, convert, ext, ratio};

/// Source hash per relative path, from the last successful run.
const MANIFEST: &str = ".ktx2-batch.json";

pub(crate) fn walk(dir: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
    for e in fs::read_dir(dir)? {
        let p = e?.path();
        if p.is_dir() {
            walk(&p, out)?;
        } else if IMAGES.contains(&ext(&p).as_str()) {
            out.push(p);
        }
    }
    Ok(())
}

pub(crate) fn rel(root: &Path, p: &Path) -> String {
    p.strip_prefix(root).unwrap_or(p).to_string_lossy().replace('\\', "/")
}

fn fnv1a(h: u64, bytes: &[u8]) -> u64 {
    bytes.iter().fold(h, |h, b| (h ^ *b as u64).wrapping_mul(0x100000001b3))
}

pub fn run(input: &Path, o: &Options, out: &Path, ctx: &Ctx) -> Result<Value> {
    if o.channels().iter().any(|c| !c.is_empty()) {
        bail!("channel packing works on a single image, not a folder");
    }
    let mut files = vec![];
    walk(input, &mut files)?;
    files.sort();
    let opts = serde_json::to_vec(o)?;
    let manifest_path = out.join(MANIFEST);
    let old: BTreeMap<String, String> = fs::read(&manifest_path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let new = Mutex::new(old.clone());
    let done = AtomicUsize::new(0);
    let mut targets: BTreeMap<PathBuf, usize> = BTreeMap::new();
    for p in &files {
        *targets.entry(p.with_extension("ktx2")).or_default() += 1;
    }
    ctx.step(0.0)?;

    let results: Vec<Value> = files
        .par_iter()
        .map(|p| -> Result<Value> {
            ctx.step(done.load(Ordering::Relaxed) as f32 / files.len() as f32)?;
            let path = rel(input, p);
            let dst = out.join(Path::new(&path).with_extension("ktx2"));
            let res = (|| -> Result<Value> {
                if targets[&p.with_extension("ktx2")] > 1 {
                    bail!("another file in the folder also writes {}", Path::new(&path).with_extension("ktx2").display());
                }
                let src = fs::read(p)?;
                let hash = format!("{:016x}", fnv1a(fnv1a(0xcbf29ce484222325, &opts), &src));
                if old.get(&path) == Some(&hash) && dst.exists() {
                    let bytes = fs::metadata(&dst)?.len() as usize;
                    return Ok(json!({ "status": "skipped", "source_bytes": src.len(), "bytes": bytes, "ratio": ratio(src.len(), bytes) }));
                }
                let kind = o.kind.resolve(&path);
                let (bytes, (w, h), _) = convert(image::load_from_memory(&src)?, o, kind, o.resize)?;
                fs::create_dir_all(dst.parent().unwrap())?;
                fs::write(&dst, &bytes)?;
                new.lock().unwrap().insert(path.clone(), hash);
                Ok(json!({ "status": "converted", "kind": kind, "width": w, "height": h,
                           "source_bytes": src.len(), "bytes": bytes.len(), "ratio": ratio(src.len(), bytes.len()) }))
            })();
            done.fetch_add(1, Ordering::Relaxed);
            let mut v = res.unwrap_or_else(|e| json!({ "status": "failed", "error": format!("{e:#}") }));
            v["path"] = json!(path);
            Ok(v)
        })
        .collect::<Result<_>>()
        .map_err(|e| if baker_core::is_cancelled(&e) { anyhow::Error::new(Cancelled) } else { e })?;

    fs::write(&manifest_path, serde_json::to_vec_pretty(&new.into_inner().unwrap())?)?;
    ctx.step(1.0)?;
    let sum = |k: &str| results.iter().filter_map(|r| r[k].as_u64()).sum::<u64>();
    let count = |s: &str| results.iter().filter(|r| r["status"] == s).count();
    Ok(json!({
        "mode": "batch",
        "files": results.len(),
        "converted": count("converted"),
        "skipped": count("skipped"),
        "failed": count("failed"),
        "source_bytes": sum("source_bytes"),
        "bytes": sum("bytes"),
        "ratio": ratio(sum("source_bytes") as usize, sum("bytes") as usize),
        "results": results,
    }))
}
