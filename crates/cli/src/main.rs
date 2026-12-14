//! Headless CLI and stdio MCP server over the same module registry.
use std::{
    io::{BufRead, Write},
    path::Path,
    process::ExitCode,
    sync::atomic::AtomicBool,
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
        ["list"] => print(&json!(MODULES.iter().map(|m| m.info()).collect::<Vec<_>>())),
        ["schema", id] => print(&module(id)?.info()["options"]),
        ["run", id, input, out, rest @ ..] => {
            let options = match rest {
                [] => Value::Null,
                [o] => serde_json::from_str(o).context("options is not valid JSON")?,
                _ => bail!(USAGE),
            };
            print(&run(id, input, out, options, &|p| {
                eprint!("\r{:>3.0}%", p * 100.0)
            })?)
        }
        ["presets", id] => print(&json!(baker_core::presets(module(id)?.id()))),
        ["save-preset", id, name, o] => baker_core::save_preset(module(id)?.id(), name, &serde_json::from_str(o).context("options is not valid JSON")?),
        ["inspect", input] => print(&inspect(input)?),
        ["mcp"] => mcp(std::io::stdin().lock(), std::io::stdout().lock()),
        _ => bail!(USAGE),
    }
}

fn module(id: &str) -> Result<&'static dyn Module> {
    baker_registry::get(id).with_context(|| format!("unknown module '{id}'"))
}

fn run(
    id: &str,
    input: &str,
    out: &str,
    options: Value,
    progress: &(dyn Fn(f32) + Sync),
) -> Result<Value> {
    let cancel = AtomicBool::new(false);
    module(id)?.run(
        Path::new(input),
        options,
        Path::new(out),
        &Ctx {
            progress,
            cancel: &cancel,
        },
    )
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
/// shortcut: no progress notifications or cancellation over MCP yet, add when an agent needs long bakes.
fn mcp(input: impl BufRead, mut output: impl Write) -> Result<()> {
    for line in input.lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Value>(&line) {
            Ok(msg) => handle(&msg),
            Err(e) => Some(
                json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": e.to_string() } }),
            ),
        };
        if let Some(r) = reply {
            writeln!(output, "{r}")?;
            output.flush()?;
        }
    }
    Ok(())
}

fn handle(msg: &Value) -> Option<Value> {
    let id = msg.get("id")?.clone(); // notifications get no reply
    let p = &msg["params"];
    let result = match msg["method"].as_str().unwrap_or_default() {
        "initialize" => Ok(json!({
            "protocolVersion": p["protocolVersion"].as_str().unwrap_or("2025-06-18"),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "graphics-mega-baker", "version": env!("CARGO_PKG_VERSION") },
        })),
        "ping" => Ok(json!({})),
        "tools/list" => {
            let mut tools: Vec<Value> = MODULES.iter().map(|m| tool(m.info())).collect();
            tools.push(json!({
                "name": INSPECT,
                "description": "Inspect a glTF/GLB: scenes, nodes, meshes, materials, textures, animations, skins, counts, sizes, extensions and validation issues.",
                "inputSchema": { "type": "object", "properties": { "input": { "type": "string", "description": "Absolute path of the .gltf or .glb file." } }, "required": ["input"] },
            }));
            Ok(json!({ "tools": tools }))
        }
        "tools/call" if p["name"] == INSPECT => match p["arguments"]["input"].as_str() {
            Some(input) => Ok(tool_result(inspect(input))),
            None => Err((-32602, "expected arguments.input")),
        },
        "tools/call" => match (
            p["name"].as_str().map(module),
            p["arguments"]["input"].as_str(),
            p["arguments"]["out"].as_str(),
        ) {
            (Some(Ok(m)), Some(input), Some(out)) => Ok(tool_result(run(
                m.id(),
                input,
                out,
                p["arguments"]["options"].clone(),
                &|_| {},
            ))),
            _ => Err((
                -32602,
                "expected a known tool name and arguments.input, arguments.out",
            )),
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

fn tool_result(r: Result<Value>) -> Value {
    match r {
        Ok(r) => {
            json!({ "content": [{ "type": "text", "text": r.to_string() }], "structuredContent": r, "isError": false })
        }
        Err(e) => {
            json!({ "content": [{ "type": "text", "text": format!("{e:#}") }], "isError": true })
        }
    }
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
            "required": ["input", "out"],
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
        assert_eq!(replies[2]["result"]["isError"], false);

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
        let list = handle(&json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" })).unwrap();
        assert_eq!(list["result"]["tools"][0]["inputSchema"]["properties"]["options"]["properties"]["preset"]["type"], "string");
        let call = json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": "ktx2",
            "arguments": { "input": input, "out": d.join("out"), "options": { "preset": "fast", "quality": 1 } } } });
        let r = &handle(&call).unwrap()["result"];
        assert_eq!(r["isError"], false, "{r}");
        assert_eq!(r["structuredContent"]["options"]["mipmaps"], false);
        assert_eq!(r["structuredContent"]["options"]["quality"], 1);
    }
}
