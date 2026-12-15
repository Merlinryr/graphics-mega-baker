# Setup

How to install everything the app, the CLI and the MCP server need, check that it works, and connect an agent. For day-to-day commands see [RUNNING.md](RUNNING.md).

## What you need

| Tool | Version | Used by | Notes |
|---|---|---|---|
| Rust | stable (edition 2024, tested on 1.100) | app, CLI, MCP | [rustup.rs](https://rustup.rs) |
| Node | 22.18 or newer (CI: 24, tested on 26) | app, web modules in the CLI/MCP | runs `src/headless/runner.ts` directly, so it needs Node's built-in TypeScript support |
| pnpm | 12 (`packageManager` in `package.json`) | everything | `corepack enable` picks the right version |
| Chrome or Edge | any recent | web modules in the CLI/MCP | runs them headless on your GPU; not needed for the app |
| A WebGPU GPU | | web modules | headless Chrome uses the hardware adapter with no flags (checked on an NVIDIA RTX 40 series) |

Per platform:
- **Windows 10/11**: WebView2 (already on Windows 11) and the Visual Studio C++ build tools (`rustup` offers them).
- **macOS**: Xcode command line tools (`xcode-select --install`).

## Install

```powershell
git clone git@github.com:Merlinryr/graphics-mega-baker.git
```

```powershell
cd graphics-mega-baker
```

```powershell
corepack enable
```

```powershell
pnpm install
```

```powershell
cargo build -p baker-cli --release
```

The CLI and MCP server is `target/release/baker` (`baker.exe` on Windows). It finds the web-module runner in the repo it was built from, so keep the clone where it is, or set `BAKER_ROOT`.

## Check it works

```powershell
pnpm test
```

```powershell
cargo test --workspace -- --include-ignored
```

The ignored tests start headless Chrome and bake on the GPU: CLI vs MCP byte parity, progress and log streaming, cancel. Then list every module, Rust and web:

```powershell
target/release/baker list
```

If only `ktx2`, `atlas` and `msdf` show up, the web runner could not start: the reason is printed on stderr and in the error of any web call (Node missing, no Chrome found, wrong `BAKER_ROOT`).

A first web bake (a 512² flow map, written to `out/flowmap`):

```powershell
target/release/baker run flowmap "" out/flowmap '{"size":512}'
```

## The app

```powershell
pnpm tauri dev
```

The first build takes about a minute. Installers: `pnpm tauri build --bundles nsis` (Windows) or `--bundles dmg` (macOS), written to `target/release/bundle/`. The installed app bakes every module itself; the CLI/MCP need the repo (above).

## Connect an agent (MCP)

The server speaks MCP over stdio: `baker mcp`. Use the absolute path of the release binary.

Claude Code:

```powershell
claude mcp add graphics-mega-baker -- C:/path/to/graphics-mega-baker/target/release/baker.exe mcp
```

Any client with a JSON config:

```json
{
  "mcpServers": {
    "graphics-mega-baker": {
      "command": "C:/path/to/graphics-mega-baker/target/release/baker.exe",
      "args": ["mcp"]
    }
  }
}
```

What the agent gets:
- One tool per module (20: 3 Rust, 17 web) plus `gltf-inspect`. Each tool's schema is the module's options; generators need no `input`. `options` may start from a saved preset: `{"preset": "web", ...overrides}`.
- Results: the bake report (outputs, sizes, checks) and the bake log as a second text block. Files land in `out`.
- Long bakes: calls run concurrently, `notifications/progress` when the call has a `progressToken`, logs as `notifications/message`, and `notifications/cancelled` stops a bake. See [RUNNING.md](RUNNING.md#mcp).
- The first web call starts Vite and headless Chrome (about 2.5 s); later calls reuse them.

## Environment variables

| Variable | Default | Effect |
|---|---|---|
| `BAKER_ROOT` | the repo the CLI was built from | where `src/headless/runner.ts` and `node_modules` are |
| `BAKER_CHROME` | Chrome, then Edge, in their usual install paths | Chromium executable for web modules; an error if set and missing |
| `BAKER_PRESETS` | `~/.graphics-mega-baker/presets` | saved presets, shared by the app, CLI and MCP |

## Troubleshooting

- **`web modules unavailable: … BAKER_CHROME … does not exist`**: fix or unset the variable.
- **`no Chrome or Edge found`**: install one, or point `BAKER_CHROME` at any Chromium.
- **`no web module runner at …`**: the binary moved away from its repo; set `BAKER_ROOT`.
- **`headless WebGPU: no adapter`** on stderr: the machine has no WebGPU GPU (CI runners, remote desktops). Rust modules and CPU-only web modules still work; GPU bakes fail.
- **A web bake answers `cancelled (the bake ignored it…)`**: it did not stop within 10 s of a cancel, so the runner stopped; the next call starts a fresh one.
- **Port 1420 busy** when starting the app: another `pnpm dev` or `tauri dev` is running. The CLI/MCP never use 1420.
