use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

use anyhow::{Context, Result, bail};
use schemars::JsonSchema;
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

#[derive(Debug)]
pub struct Cancelled;

impl std::fmt::Display for Cancelled {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("cancelled")
    }
}

impl std::error::Error for Cancelled {}

pub struct Ctx<'a> {
    pub progress: &'a (dyn Fn(f32) + Sync),
    pub cancel: &'a AtomicBool,
}

impl Ctx<'_> {
    /// Report progress (0..1) and bail out if cancelled. Call it often.
    pub fn step(&self, p: f32) -> Result<()> {
        if self.cancel.load(Ordering::Relaxed) {
            bail!(Cancelled);
        }
        (self.progress)(p);
        Ok(())
    }
}

/// What a module implements: a pure function of input + options.
pub trait Bake: Send + Sync {
    type Options: DeserializeOwned + Serialize + JsonSchema;
    const ID: &'static str;
    /// Accepted input extensions, `*` for any.
    const INPUTS: &'static [&'static str];
    /// File names the bake writes into the output folder.
    const OUTPUTS: &'static [&'static str];
    /// Returns the module-specific part of the report.
    fn bake(&self, input: &Path, options: &Self::Options, out: &Path, ctx: &Ctx) -> Result<Value>;
}

/// Object-safe view used by the registry, UI, CLI and MCP.
pub trait Module: Send + Sync {
    fn id(&self) -> &'static str;
    fn info(&self) -> Value;
    fn run(&self, input: &Path, options: Value, out: &Path, ctx: &Ctx) -> Result<Value>;
}

impl<T: Bake> Module for T {
    fn id(&self) -> &'static str {
        T::ID
    }

    fn info(&self) -> Value {
        json!({
            "id": T::ID,
            "inputs": T::INPUTS,
            "outputs": T::OUTPUTS,
            // Inlined: the UI form and MCP clients read flat properties.
            "options": schemars::generate::SchemaSettings::draft2020_12()
                .with(|s| s.inline_subschemas = true)
                .into_generator()
                .into_root_schema_for::<T::Options>(),
        })
    }

    fn run(&self, input: &Path, options: Value, out: &Path, ctx: &Ctx) -> Result<Value> {
        let options = with_preset(T::ID, if options.is_null() { json!({}) } else { options })?;
        let options: T::Options = serde_json::from_value(options).context("invalid options")?;
        let name = input.file_name().context("input is not a file")?.to_string_lossy();
        fs::create_dir_all(out)?;
        let data = self.bake(input, &options, out, ctx)?;
        // No paths, times or unordered maps: same inputs, options and output folder state give a byte-identical report.
        let report = json!({
            "module": T::ID,
            "input": name,
            "options": options,
            "outputs": T::OUTPUTS,
            "data": data,
        });
        fs::write(out.join(format!("{}.report.json", T::ID)), serde_json::to_vec_pretty(&report)?)?;
        Ok(report)
    }
}

/// Saved option sets, shared by the UI, CLI and MCP: `<home>/.graphics-mega-baker/presets/<module>/<name>.json`.
/// `BAKER_PRESETS` overrides the root folder.
pub fn presets_dir(module: &str) -> PathBuf {
    let root = std::env::var_os("BAKER_PRESETS").map(PathBuf::from).unwrap_or_else(|| {
        std::env::home_dir().unwrap_or_default().join(".graphics-mega-baker").join("presets")
    });
    root.join(module)
}

fn preset_path(module: &str, name: &str) -> Result<PathBuf> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        bail!("preset name '{name}' must be letters, digits, '-' or '_'");
    }
    Ok(presets_dir(module).join(format!("{name}.json")))
}

pub fn presets(module: &str) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(presets_dir(module))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().to_str()?.strip_suffix(".json").map(str::to_owned))
        .collect();
    names.sort();
    names
}

pub fn load_preset(module: &str, name: &str) -> Result<Value> {
    let p = preset_path(module, name)?;
    serde_json::from_slice(&fs::read(&p).with_context(|| format!("unknown preset '{name}'"))?).context("invalid preset")
}

pub fn save_preset(module: &str, name: &str, options: &Value) -> Result<()> {
    let p = preset_path(module, name)?;
    fs::create_dir_all(p.parent().unwrap())?;
    Ok(fs::write(p, serde_json::to_vec_pretty(options)?)?)
}

/// `{ "preset": "name", ...overrides }` → the preset's options with the overrides on top.
pub fn with_preset(module: &str, mut options: Value) -> Result<Value> {
    let Some(name) = options.as_object_mut().and_then(|o| o.remove("preset")) else { return Ok(options) };
    let name = name.as_str().context("preset must be a name")?;
    let mut base = load_preset(module, name)?;
    if let (Some(b), Some(o)) = (base.as_object_mut(), options.as_object()) {
        b.extend(o.clone());
    }
    Ok(base)
}

pub fn is_cancelled(err: &anyhow::Error) -> bool {
    err.is::<Cancelled>()
}
