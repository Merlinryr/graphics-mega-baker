#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use baker_core::{Ctx, is_cancelled};
use serde_json::Value;
use tauri::{State, ipc::Channel};

/// Cancel flag of the running bake; one bake at a time.
#[derive(Default)]
struct Job(Mutex<Option<Arc<AtomicBool>>>);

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
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut j = job.0.lock().unwrap();
        if j.is_some() {
            return Err("a bake is already running".into());
        }
        *j = Some(cancel.clone());
    }
    let res = tauri::async_runtime::spawn_blocking(move || {
        let ctx = Ctx { progress: &|p| _ = progress.send(p), cancel: &cancel };
        m.run(&input, options, &out, &ctx)
            .map_err(|e| if is_cancelled(&e) { "cancelled".into() } else { format!("{e:#}") })
    })
    .await;
    *job.0.lock().unwrap() = None;
    res.map_err(|e| e.to_string())?
}

#[tauri::command]
fn cancel(job: State<'_, Job>) {
    if let Some(c) = &*job.0.lock().unwrap() {
        c.store(true, Ordering::Relaxed);
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Job::default())
        .invoke_handler(tauri::generate_handler![modules, bake, cancel])
        .run(tauri::generate_context!())
        .expect("failed to run app");
}
