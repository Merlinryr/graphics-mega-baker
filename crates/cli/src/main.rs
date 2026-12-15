//! Headless CLI and stdio MCP server over the same module registry.
use std::{
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdin, ChildStdout, Command, ExitCode, Stdio},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

use anyhow::{Context, Result, bail};
use baker_core::{Ctx, Module};
use baker_registry::MODULES;
use serde_json::{Value, json};

const USAGE: &str = "usage: baker list | schema <module> | run <module> <input> <out> [options-json] | presets <module> | save-preset <module> <name> <options-json> | inspect <gltf> | mcp\n  options-json may name a saved preset: {\"preset\":\"web\", ...overrides}";
const INSPECT: &str = "gltf-inspect";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match cli(&args.iter().map(String::as_str).collect::<Vec<_>>()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("error: {e:#}");
            ExitCode::FAILURE
        }
    }
}

fn cli(args: &[&str]) -> Result<()> {
    let print = |v: &Value| -> Result<()> {
        println!("{}", serde_json::to_string_pretty(v)?);
        Ok(())
    };
    match args {
        ["list"] => print(&json!(infos())),
        ["schema", id] => print(&info(id)?["options"]),
        ["run", id, input, out, rest @ ..] => {
            let options = match rest {
                [] => Value::Null,
                [o] => serde_json::from_str(o).context("options is not valid JSON")?,
                _ => bail!(USAGE),
            };
            let cancel = AtomicBool::new(false);
            let report = run(id, input, out, options, &|p| eprint!("\r{:>3.0}%", p * 100.0), &|l| eprintln!("\r{l}"), &cancel)?;
            eprintln!();
            print(&report)
        }
        ["presets", id] => print(&json!(baker_core::presets(info(id)?["id"].as_str().unwrap_or_default()))),
        ["save-preset", id, name, o] => baker_core::save_preset(info(id)?["id"].as_str().unwrap_or_default(), name, &serde_json::from_str(o).context("options is not valid JSON")?),
        ["inspect", input] => print(&inspect(input)?),
        ["mcp"] => mcp(std::io::stdin().lock(), std::io::stdout()),
        _ => bail!(USAGE),
    }
}

fn module(id: &str) -> Result<&'static dyn Module> {
    baker_registry::get(id).with_context(|| format!("unknown module '{id}'"))
}

/// Rust modules first, then web modules.
fn infos() -> Vec<Value> {
    MODULES.iter().map(|m| m.info()).chain(web_infos().iter().cloned()).collect()
}

/// Rust ids never start the web runner.
fn info(id: &str) -> Result<Value> {
    match baker_registry::get(id) {
        Some(m) => Ok(m.info()),
        None => web_infos().iter().find(|i| i["id"] == id).cloned().with_context(|| match WEB_DOWN.get() {
            Some(why) => format!("unknown module '{id}' (web modules unavailable: {why})"),
            None => format!("unknown module '{id}'"),
        }),
    }
}

/// Web modules (`modules/*/ui/*/bake.ts`) run on WebGPU in headless Chrome through `src/headless/runner.ts`:
/// one runner per process, started on first use, fed one JSON request per line. It exits when our stdin pipe closes.
struct Runner {
    _child: Child,
    stdin: Mutex<ChildStdin>,
    stdout: BufReader<ChildStdout>,
}
static RUNNER: Mutex<Option<Runner>> = Mutex::new(None);

/// One request at a time: a call waits here while another web bake runs.
fn web(req: Value, progress: &(dyn Fn(f32) + Sync), log: &(dyn Fn(&str) + Sync), cancel: &AtomicBool) -> Result<Value> {
    let mut slot = RUNNER.lock().unwrap_or_else(|e| e.into_inner());
    if cancel.load(Ordering::Relaxed) {
        bail!("cancelled");
    }
    if slot.is_none() {
        let root = std::env::var("BAKER_ROOT").unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../..").into());
        let script = Path::new(&root).join("src/headless/runner.ts");
        if !script.exists() {
            bail!("no web module runner at {} (set BAKER_ROOT to the repo)", script.display());
        }
        let mut child = Command::new("node")
            .arg(&script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .context("cannot start the web module runner (needs Node on PATH)")?;
        let (stdin, stdout) = (child.stdin.take().unwrap(), BufReader::new(child.stdout.take().unwrap()));
        *slot = Some(Runner { _child: child, stdin: Mutex::new(stdin), stdout });
    }
    let r = slot.as_mut().unwrap();
    let send = |v: Value| -> std::io::Result<()> {
        let mut i = r.stdin.lock().unwrap_or_else(|e| e.into_inner());
        writeln!(i, "{v}")?;
        i.flush()
    };
    let done = AtomicBool::new(false);
    let reply = thread::scope(|s| {
        // forwards a cancel; the runner itself stops a bake that ignores it
        s.spawn(|| {
            while !done.load(Ordering::Relaxed) && !cancel.load(Ordering::Relaxed) {
                thread::sleep(Duration::from_millis(50));
            }
            if !done.load(Ordering::Relaxed) {
                let _ = send(json!({ "cancel": true }));
            }
        });
        let reply = (|| -> Result<Value> {
            send(req)?;
            loop {
                let mut line = String::new();
                if r.stdout.read_line(&mut line)? == 0 {
                    bail!("runner exited");
                }
                let mut msg: Value = serde_json::from_str(&line).context("bad line from the web module runner")?;
                if let Some(p) = msg["progress"].as_f64() {
                    progress(p as f32);
                } else if let Some(l) = msg["log"].as_str() {
                    log(l);
                } else if let Some(e) = msg["error"].as_str() {
                    bail!("{e}");
                } else {
                    return Ok(msg["ok"].take());
                }
            }
        })();
        done.store(true, Ordering::Relaxed);
        reply
    });
    if let Err(e) = &reply
        && e.to_string() == "runner exited"
    {
        *slot = None;
        bail!(if cancel.load(Ordering::Relaxed) { "cancelled (the bake ignored it, so the runner stopped; it restarts on the next call)" } else { "the web module runner exited (see its stderr)" });
    }
    reply
}

/// Why web modules are missing, for errors an agent reads (it never sees our stderr).
static WEB_DOWN: OnceLock<String> = OnceLock::new();

/// Without Node or Chrome only the Rust modules are listed.
fn web_infos() -> &'static [Value] {
    static INFOS: OnceLock<Vec<Value>> = OnceLock::new();
    INFOS.get_or_init(|| match web(json!({ "list": true }), &|_| {}, &|_| {}, &AtomicBool::new(false)) {
        Ok(Value::Array(v)) => v,
        r => {
            let why = WEB_DOWN.get_or_init(|| r.err().map_or("bad list".into(), |e| format!("{e:#}")));
            eprintln!("web modules unavailable: {why}");
            vec![]
        }
    })
}

fn run(
    id: &str,
    input: &str,
    out: &str,
    options: Value,
    progress: &(dyn Fn(f32) + Sync),
    log: &(dyn Fn(&str) + Sync),
    cancel: &AtomicBool,
) -> Result<Value> {
    if baker_registry::get(id).is_none() {
        info(id)?;
        let options = baker_core::with_preset(id, if options.is_null() { json!({}) } else { options })?;
        return web(json!({ "run": { "id": id, "input": input, "out": out, "options": options } }), progress, log, cancel);
    }
    module(id)?.run(Path::new(input), options, Path::new(out), &Ctx { progress, cancel })
}

fn inspect(input: &str) -> Result<Value> {
    let path = Path::new(input);
    let bytes = std::fs::read(path).with_context(|| format!("cannot read {input}"))?;
    Ok(gltf_inspect::inspect(
        &bytes,
        path.parent().unwrap_or(Path::new(".")),
    ))
}

/// Newline-delimited JSON-RPC over stdio, as MCP specifies.
/// Tool calls run on their own threads, so `notifications/cancelled` and other requests are read while a bake runs;
/// bakes report `notifications/progress` (when the call has a progressToken) and log as `notifications/message`.
fn mcp(input: impl BufRead, output: impl Write + Send) -> Result<()> {
    let output = Mutex::new(output);
    let send = |v: &Value| {
        let mut o = output.lock().unwrap_or_else(|e| e.into_inner());
        let _ = writeln!(o, "{v}").and_then(|()| o.flush());
    };
    let calls = Mutex::new(std::collections::HashMap::<String, Arc<AtomicBool>>::new());
    thread::scope(|s| -> Result<()> {
        for line in input.lines() {
            let line = line?;
            if line.trim().is_empty() {
                continue;
            }
            let msg = match serde_json::from_str::<Value>(&line) {
                Ok(msg) => msg,
                Err(e) => {
                    send(&json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": e.to_string() } }));
                    continue;
                }
            };
            match msg["method"].as_str() {
                Some("notifications/cancelled") => {
                    if let Some(c) = calls.lock().unwrap().get(&msg["params"]["requestId"].to_string()) {
                        c.store(true, Ordering::Relaxed);
                    }
                }
                Some("tools/call") if msg.get("id").is_some() => {
                    let key = msg["id"].to_string();
                    let cancel = Arc::new(AtomicBool::new(false));
                    calls.lock().unwrap().insert(key.clone(), cancel.clone());
                    let (send, calls) = (&send, &calls);
                    s.spawn(move || {
                        let reply = handle(&msg, &|n| send(&n), &cancel);
                        calls.lock().unwrap().remove(&key);
                        if let Some(r) = reply {
                            send(&r);
                        }
                    });
                }
                _ => {
                    if let Some(r) = handle(&msg, &|_| {}, &AtomicBool::new(false)) {
                        send(&r);
                    }
                }
            }
        }
        // stdin closed: finish the calls in flight (their files land), then exit; a client that wants them gone kills us
        Ok(())
    })
}

fn handle(msg: &Value, notify: &(dyn Fn(Value) + Sync), cancel: &AtomicBool) -> Option<Value> {
    let id = msg.get("id")?.clone(); // notifications get no reply
    let p = &msg["params"];
    let result = match msg["method"].as_str().unwrap_or_default() {
        "initialize" => Ok(json!({
            "protocolVersion": p["protocolVersion"].as_str().unwrap_or("2025-06-18"),
            "capabilities": { "tools": {}, "logging": {} },
            "serverInfo": { "name": "graphics-mega-baker", "version": env!("CARGO_PKG_VERSION") },
        })),
        "ping" | "logging/setLevel" => Ok(json!({})),
        "tools/list" => {
            let mut tools: Vec<Value> = infos().into_iter().map(tool).collect();
            tools.push(json!({
                "name": INSPECT,
                "description": "Inspect a glTF/GLB: scenes, nodes, meshes, materials, textures, animations, skins, counts, sizes, extensions and validation issues.",
                "inputSchema": { "type": "object", "properties": { "input": { "type": "string", "description": "Absolute path of the .gltf or .glb file." } }, "required": ["input"] },
            }));
            Ok(json!({ "tools": tools }))
        }
        "tools/call" if p["name"] == INSPECT => match p["arguments"]["input"].as_str() {
            Some(input) => Ok(tool_result(inspect(input), vec![])),
            None => Err((-32602, "expected arguments.input")),
        },
        "tools/call" => match (
            p["name"].as_str().filter(|n| info(n).is_ok()),
            p["arguments"]["input"].as_str(),
            p["arguments"]["out"].as_str(),
        ) {
            // generators (no inputs) need no input
            (Some(name), input, Some(out)) if input.is_some() || info(name).is_ok_and(|i| i["inputs"] == json!([])) => {
                let token = p["_meta"]["progressToken"].clone();
                let last = Mutex::new(-1.0f32);
                let lines = Mutex::new(Vec::<String>::new());
                // progress must increase: send at most every 1% and once at 100%
                let progress = |v: f32| {
                    let mut l = last.lock().unwrap();
                    if !token.is_null() && (v >= *l + 0.01 || (v >= 1.0 && *l < 1.0)) {
                        *l = v;
                        notify(json!({ "jsonrpc": "2.0", "method": "notifications/progress", "params": { "progressToken": token, "progress": v, "total": 1.0 } }));
                    }
                };
                let log = |text: &str| {
                    lines.lock().unwrap().push(text.to_owned());
                    notify(json!({ "jsonrpc": "2.0", "method": "notifications/message", "params": { "level": "info", "logger": name, "data": text } }));
                };
                let r = run(name, input.unwrap_or_default(), out, p["arguments"]["options"].clone(), &progress, &log, cancel);
                Ok(tool_result(r, lines.into_inner().unwrap()))
            }
            (None, ..) => return Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32602, "message": info(p["name"].as_str().unwrap_or_default()).err().map_or(String::new(), |e| e.to_string()) } })),
            _ => Err((-32602, "expected arguments.input (the module reads a file) and arguments.out")),
        },
        _ => Err((-32601, "method not found")),
    };
    Some(match result {
        Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
        Err((code, message)) => {
            json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
        }
    })
}

/// The bake log rides along as a second text block: oracles and warnings ("raise ray_distance") are for the agent too.
fn tool_result(r: Result<Value>, log: Vec<String>) -> Value {
    let (text, mut out) = match r {
        Ok(r) => (r.to_string(), json!({ "structuredContent": r, "isError": false })),
        Err(e) => (format!("{e:#}"), json!({ "isError": true })),
    };
    let mut content = vec![json!({ "type": "text", "text": text })];
    if !log.is_empty() {
        content.push(json!({ "type": "text", "text": format!("log:\n{}", log.join("\n")) }));
    }
    out["content"] = json!(content);
    out
}

fn tool(mut info: Value) -> Value {
    let id = info["id"].as_str().unwrap_or_default().to_owned();
    info["options"]["properties"]["preset"] = json!({ "type": "string", "description": "Saved preset to start from; the other options override it." });
    json!({
        "name": id,
        "description": format!("Bake with the '{id}' module (inputs: {}). Writes {} and {id}.report.json into `out`; returns the report. Saved presets: {:?}, used as options {{\"preset\": name, ...overrides}}.", info["inputs"], info["outputs"], baker_core::presets(&id)),
        "inputSchema": {
            "type": "object",
            "properties": {
                "input": { "type": "string", "description": "Absolute path of the input file." },
                "out": { "type": "string", "description": "Absolute path of the output folder." },
                "options": info["options"],
            },
            "required": if info["inputs"] == json!([]) { json!(["out"]) } else { json!(["input", "out"]) },
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn ui_cli_and_mcp_give_identical_bytes() {
        let d = std::env::temp_dir().join(format!("baker-cli-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let input = d.join("in.png");
        image::RgbaImage::from_pixel(8, 8, image::Rgba([200, 100, 50, 255])).save(&input).unwrap();
        let opts = json!({ "quality": 0 });
        let (i, path) = (input.to_str().unwrap(), |n: &str| {
            d.join(n).to_str().unwrap().to_owned()
        });

        // UI path: the Tauri command calls Module::run exactly like this.
        let cancel = AtomicBool::new(false);
        module("ktx2")
            .unwrap()
            .run(
                &input,
                opts.clone(),
                &d.join("ui"),
                &Ctx {
                    progress: &|_| {},
                    cancel: &cancel,
                },
            )
            .unwrap();
        cli(&["run", "ktx2", i, &path("cli"), &opts.to_string()]).unwrap();
        let reqs = [
            json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18" } }),
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
            json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
            json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "ktx2", "arguments": { "input": i, "out": path("mcp"), "options": opts } } }),
        ];
        let stdin = reqs
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        let mut stdout = Vec::new();
        mcp(stdin.as_bytes(), &mut stdout).unwrap();
        let replies: Vec<Value> = String::from_utf8(stdout)
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(replies.len(), 3, "notification must not be answered");
        assert_eq!(replies[1]["result"]["tools"][0]["name"], "ktx2");
        assert_eq!(replies[2]["result"]["isError"], false, "{}", replies[2]);

        for f in ["in.ktx2", "ktx2.report.json"] {
            let ui = fs::read(d.join("ui").join(f)).unwrap();
            assert_eq!(
                ui,
                fs::read(d.join("cli").join(f)).unwrap(),
                "{f}: ui vs cli"
            );
            assert_eq!(
                ui,
                fs::read(d.join("mcp").join(f)).unwrap(),
                "{f}: ui vs mcp"
            );
        }
    }
}

#[cfg(test)]
mod web_tests {
    use super::*;
    use std::fs;

    /// Needs Node and Chrome: `cargo test -p baker-cli -- --ignored`
    #[test]
    #[ignore]
    fn web_module_cli_and_mcp_give_identical_bytes() {
        let d = std::env::temp_dir().join(format!("baker-cli-web-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        let opts = json!({ "size": 128 });
        cli(&["run", "flowmap", "", d.join("cli").to_str().unwrap(), &opts.to_string()]).unwrap();
        let call = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "flowmap", "arguments": { "out": d.join("mcp"), "options": opts } } });
        let r = &handle(&call, &|_| {}, &AtomicBool::new(false)).unwrap()["result"];
        assert_eq!(r["isError"], false, "{r}");
        assert_eq!(r["structuredContent"]["options"]["cells"], 4, "schema defaults applied");
        for f in ["flowmap.png", "flowmap.rg32f.bin"] {
            assert_eq!(fs::read(d.join("cli").join(f)).unwrap(), fs::read(d.join("mcp").join(f)).unwrap(), "{f}");
        }
    }
}

#[cfg(test)]
mod long_bake_tests {
    use super::*;

    fn replies(input: &[Value]) -> Vec<Value> {
        let stdin = input.iter().map(Value::to_string).collect::<Vec<_>>().join("\n");
        let mut out = Vec::new();
        mcp(stdin.as_bytes(), &mut out).unwrap();
        String::from_utf8(out).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    #[test]
    fn mcp_cancels_a_call_in_flight() {
        let d = std::env::temp_dir().join(format!("baker-cancel-{}", std::process::id()));
        let input = d.join("in.png");
        std::fs::create_dir_all(&d).unwrap();
        image::RgbaImage::from_pixel(64, 64, image::Rgba([9, 9, 9, 255])).save(&input).unwrap();
        // the cancel is read while the call's thread runs (or before it starts): either way the bake stops
        let r = replies(&[
            json!({ "jsonrpc": "2.0", "id": "k", "method": "tools/call", "params": { "name": "ktx2", "arguments": { "input": input, "out": d.join("out") } } }),
            json!({ "jsonrpc": "2.0", "method": "notifications/cancelled", "params": { "requestId": "k" } }),
            json!({ "jsonrpc": "2.0", "id": 2, "method": "ping" }),
        ]);
        let call = r.iter().find(|m| m["id"] == "k").unwrap();
        assert!(r.iter().any(|m| m["id"] == 2), "ping answered while the call is open");
        // ktx2 on 64² may finish before its first cancel check; if not, it must say cancelled
        assert!(call["result"]["isError"] == false || format!("{call}").contains("cancel"), "{call}");
    }

    /// Needs Node and Chrome: `cargo test -p baker-cli -- --ignored`
    #[test]
    #[ignore]
    fn web_bake_streams_progress_and_logs_over_mcp() {
        let d = std::env::temp_dir().join(format!("baker-progress-{}", std::process::id()));
        let r = replies(&[json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "cloudnoise", "_meta": { "progressToken": 7 }, "arguments": { "out": d, "options": { "size": 32 } } } })]);
        let progress: Vec<f64> = r.iter().filter(|m| m["method"] == "notifications/progress").map(|m| m["params"]["progress"].as_f64().unwrap()).collect();
        assert!(progress.len() > 2 && progress.windows(2).all(|w| w[1] > w[0]), "increasing progress: {progress:?} {r:?}");
        assert_eq!(r.iter().find(|m| m["method"] == "notifications/progress").unwrap()["params"]["progressToken"], 7);
        assert!(r.iter().any(|m| m["method"] == "notifications/message" && m["params"]["logger"] == "cloudnoise"));
        let done = &r.last().unwrap()["result"];
        assert_eq!(done["isError"], false, "{done}");
        assert!(done["content"][1]["text"].as_str().unwrap().starts_with("log:\nshape"), "{done}");
    }

    /// Needs Node and Chrome: cancels from the first progress report, so the bake is surely running.
    #[test]
    #[ignore]
    fn web_bake_stops_on_cancel_and_the_runner_keeps_serving() {
        let d = std::env::temp_dir().join(format!("baker-webcancel-{}", std::process::id()));
        let cancel = AtomicBool::new(false);
        let r = run("cloudnoise", "", d.to_str().unwrap(), json!({}), &|_| cancel.store(true, Ordering::Relaxed), &|_| {}, &cancel);
        assert_eq!(r.unwrap_err().to_string(), "cancelled");
        let ok = run("flowmap", "", d.to_str().unwrap(), json!({ "size": 64 }), &|_| {}, &|_| {}, &AtomicBool::new(false));
        assert_eq!(ok.unwrap()["module"], "flowmap");
    }
}

#[cfg(test)]
mod preset_tests {
    use super::*;
    use std::fs;

    #[test]
    fn mcp_runs_with_a_saved_preset() {
        let d = std::env::temp_dir().join(format!("baker-cli-preset-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        // SAFETY: the only test in this binary that reads BAKER_PRESETS.
        unsafe { std::env::set_var("BAKER_PRESETS", d.join("presets")) };
        let input = d.join("in.png");
        image::RgbaImage::from_pixel(8, 8, image::Rgba([1, 2, 3, 255])).save(&input).unwrap();
        cli(&["save-preset", "ktx2", "fast", r#"{"quality":0,"mipmaps":false}"#]).unwrap();
        let list = handle(&json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }), &|_| {}, &AtomicBool::new(false)).unwrap();
        assert_eq!(list["result"]["tools"][0]["inputSchema"]["properties"]["options"]["properties"]["preset"]["type"], "string");
        let call = json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": "ktx2",
            "arguments": { "input": input, "out": d.join("out"), "options": { "preset": "fast", "quality": 1 } } } });
        let r = &handle(&call, &|_| {}, &AtomicBool::new(false)).unwrap()["result"];
        assert_eq!(r["isError"], false, "{r}");
        assert_eq!(r["structuredContent"]["options"]["mipmaps"], false);
        assert_eq!(r["structuredContent"]["options"]["quality"], 1);
    }
}
