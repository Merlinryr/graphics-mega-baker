#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, SystemTime},
};

use baker_core::{Ctx, is_cancelled};
use percent_encoding::percent_decode_str;
use serde_json::{Value, json};
use tauri::{
    State,
    ipc::{Channel, InvokeBody, Request},
};

/// Cancel flag of each module's running bake: modules are independent, one bake per module at a time.
#[derive(Default)]
struct Job(Mutex<HashMap<String, Arc<AtomicBool>>>);

#[tauri::command]
fn modules() -> Vec<Value> {
    baker_registry::MODULES.iter().map(|m| m.info()).collect()
}

#[tauri::command]
async fn bake(
    job: State<'_, Job>,
    module: String,
    input: PathBuf,
    options: Value,
    out: PathBuf,
    progress: Channel<f32>,
) -> Result<Value, String> {
    let m = baker_registry::get(&module).ok_or("unknown module")?;
    // 2 s slack: FAT-style timestamps round down
    let since = SystemTime::now() - Duration::from_secs(2);
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut j = job.0.lock().unwrap();
        if j.contains_key(&module) {
            return Err("a bake is already running".into());
        }
        j.insert(module.clone(), cancel.clone());
    }
    let res = tauri::async_runtime::spawn_blocking(move || {
        let ctx = Ctx { progress: &|p| _ = progress.send(p), cancel: &cancel };
        let mut report = m
            .run(&input, options, &out, &ctx)
            .map_err(|e| if is_cancelled(&e) { "cancelled".to_string() } else { format!("{e:#}") })?;
        // UI-only: what this bake wrote, so every module gets output previews; the core report stays deterministic
        report["files"] = walk(&out, Some(since));
        Ok(report)
    })
    .await;
    job.0.lock().unwrap().remove(&module);
    res.map_err(|e| e.to_string())?
}

/// Files under `root` as `{ path (relative, '/'), bytes }`, sorted; only those modified after `since` if given.
// shortcut: stops after 20k entries so a huge output folder (Downloads) stays fast; index the folder if outputs go missing
fn walk(root: &Path, since: Option<SystemTime>) -> Value {
    let (mut files, mut stack, mut seen) = (vec![], vec![root.to_path_buf()], 0);
    'outer: while let Some(dir) = stack.pop() {
        for e in fs::read_dir(&dir).into_iter().flatten().flatten() {
            seen += 1;
            if seen > 20_000 {
                break 'outer;
            }
            let Ok(meta) = e.metadata() else { continue };
            if meta.is_dir() {
                if !e.file_name().to_string_lossy().starts_with('.') {
                    stack.push(e.path());
                }
                continue;
            }
            if since.is_some_and(|s| meta.modified().map_or(true, |t| t < s)) {
                continue;
            }
            let rel = e.path().strip_prefix(root).unwrap_or(&e.path()).to_string_lossy().replace('\\', "/");
            files.push((rel, meta.len()));
        }
    }
    files.sort();
    files.into_iter().map(|(path, bytes)| json!({ "path": path, "bytes": bytes })).collect()
}

/// Size of a file, or the files of a folder, for the input preview.
#[tauri::command]
fn is_dir(path: PathBuf) -> bool {
    path.is_dir()
}

#[tauri::command]
fn probe(path: PathBuf) -> Result<Value, String> {
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    Ok(if meta.is_dir() {
        json!({ "dir": true, "bytes": 0, "files": walk(&path, None) })
    } else {
        json!({ "dir": false, "bytes": meta.len(), "files": [] })
    })
}

#[tauri::command]
fn presets(module: String) -> Vec<String> {
    baker_core::presets(&module)
}

#[tauri::command]
fn load_preset(module: String, name: String) -> Result<Value, String> {
    baker_core::load_preset(&module, &name).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
fn save_preset(module: String, name: String, options: Value) -> Result<(), String> {
    baker_core::save_preset(&module, &name, &options).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
fn cancel(job: State<'_, Job>, module: String) {
    if let Some(c) = job.0.lock().unwrap().get(&module) {
        c.store(true, Ordering::Relaxed);
    }
}

/// Raw-bytes commands carry their path in a percent-encoded header, since headers are ASCII.
fn header_path(req: &Request, key: &str) -> Result<PathBuf, String> {
    let v = req.headers().get(key).ok_or(format!("missing {key} header"))?;
    let v = v.to_str().map_err(|e| e.to_string())?;
    Ok(PathBuf::from(&*percent_decode_str(v).decode_utf8().map_err(|e| e.to_string())?))
}

fn raw_body(req: &Request) -> Result<Vec<u8>, String> {
    match req.body() {
        InvokeBody::Raw(b) => Ok(b.clone()),
        _ => Err("expected raw bytes".into()),
    }
}

#[tauri::command]
async fn inspect(req: Request<'_>) -> Result<Value, String> {
    let (bytes, dir) = (raw_body(&req)?, header_path(&req, "dir")?);
    tauri::async_runtime::spawn_blocking(move || gltf_inspect::inspect(&bytes, &dir))
        .await
        .map_err(|e| e.to_string())
}

/// Export target comes from the save dialog the user just answered.
#[tauri::command]
async fn write_file(req: Request<'_>) -> Result<(), String> {
    let path = header_path(&req, "path")?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::write(path, raw_body(&req)?).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Job::default())
        .invoke_handler(tauri::generate_handler![modules, bake, cancel, presets, load_preset, save_preset, inspect, write_file, probe, is_dir])
        .run(tauri::generate_context!())
        .expect("failed to run app");
}
