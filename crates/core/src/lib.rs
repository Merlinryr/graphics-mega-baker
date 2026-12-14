use std::{
    fs,
    path::Path,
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
            "options": schemars::schema_for!(T::Options),
        })
    }

    fn run(&self, input: &Path, options: Value, out: &Path, ctx: &Ctx) -> Result<Value> {
        let options = if options.is_null() { json!({}) } else { options };
        let options: T::Options = serde_json::from_value(options).context("invalid options")?;
        let name = input.file_name().context("input is not a file")?.to_string_lossy();
        fs::create_dir_all(out)?;
        let data = self.bake(input, &options, out, ctx)?;
        // No paths, times or unordered maps: the report must be byte-identical across runs.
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

pub fn is_cancelled(err: &anyhow::Error) -> bool {
    err.is::<Cancelled>()
}
