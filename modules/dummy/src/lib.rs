//! Reference module: hashes the input and writes seeded noise, slowly, to exercise progress and cancel.
use std::{fs, path::Path, thread, time::Duration};

use anyhow::Result;
use baker_core::{Bake, Ctx};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub struct Dummy;

#[derive(Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct Options {
    /// Number of work steps.
    #[schemars(range(min = 1, max = 10000))]
    pub steps: u32,
    /// Simulated work per step, in milliseconds; capped so cancel stays under 100 ms.
    #[schemars(range(max = 50))]
    pub step_ms: u64,
    /// Noise seed.
    pub seed: u64,
    /// Output size in bytes.
    #[schemars(range(max = 16777216))]
    pub size: u32,
}

impl Default for Options {
    fn default() -> Self {
        Self { steps: 20, step_ms: 25, seed: 0, size: 4096 }
    }
}

fn fnv1a(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf29ce484222325, |h, b| (h ^ *b as u64).wrapping_mul(0x100000001b3))
}

impl Bake for Dummy {
    type Options = Options;
    const ID: &'static str = "dummy";
    const INPUTS: &'static [&'static str] = &["*"];
    const OUTPUTS: &'static [&'static str] = &["dummy.bin"];

    fn bake(&self, input: &Path, o: &Options, out: &Path, ctx: &Ctx) -> Result<Value> {
        let bytes = fs::read(input)?;
        let hash = fnv1a(&bytes);
        let steps = o.steps.clamp(1, 10000);
        for i in 0..steps {
            ctx.step(i as f32 / steps as f32)?;
            thread::sleep(Duration::from_millis(o.step_ms.min(50)));
        }
        let mut x = (o.seed ^ hash) | 1;
        let noise: Vec<u8> = (0..o.size.min(1 << 24))
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                x as u8
            })
            .collect();
        fs::write(out.join("dummy.bin"), &noise)?;
        ctx.step(1.0)?;
        Ok(json!({ "input_bytes": bytes.len(), "input_fnv1a": format!("{hash:016x}"), "output_bytes": noise.len() }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use baker_core::{Module, is_cancelled};
    use std::{
        sync::atomic::{AtomicBool, Ordering},
        time::Instant,
    };

    fn tmp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("baker-dummy-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn deterministic_and_validated() {
        let d = tmp("det");
        let input = d.join("in.txt");
        fs::write(&input, b"hello").unwrap();
        let cancel = AtomicBool::new(false);
        let ctx = Ctx { progress: &|_| {}, cancel: &cancel };
        let opts = json!({ "steps": 2, "step_ms": 0, "seed": 7 });
        let a = Dummy.run(&input, opts.clone(), &d.join("a"), &ctx).unwrap();
        let b = Dummy.run(&input, opts, &d.join("b"), &ctx).unwrap();
        assert_eq!(a, b);
        for f in ["dummy.bin", "dummy.report.json"] {
            assert_eq!(fs::read(d.join("a").join(f)).unwrap(), fs::read(d.join("b").join(f)).unwrap());
        }
        assert!(Dummy.run(&input, json!({ "nope": 1 }), &d.join("c"), &ctx).is_err());
    }

    #[test]
    fn cancel_returns_within_100ms() {
        let d = tmp("cancel");
        let input = d.join("in.txt");
        fs::write(&input, b"x").unwrap();
        let cancel = AtomicBool::new(false);
        thread::scope(|s| {
            let h = s.spawn(|| {
                let ctx = Ctx { progress: &|_| {}, cancel: &cancel };
                let r = Dummy.run(&input, json!({ "steps": 10000, "step_ms": 10 }), &d, &ctx);
                (r, Instant::now())
            });
            thread::sleep(Duration::from_millis(50));
            let t = Instant::now();
            cancel.store(true, Ordering::Relaxed);
            let (r, done) = h.join().unwrap();
            assert!(is_cancelled(&r.unwrap_err()));
            assert!(done - t < Duration::from_millis(100), "took {:?}", done - t);
        });
    }
}
