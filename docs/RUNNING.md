# Running

Run every command from the repo root. First-time install, MCP client config, environment variables and troubleshooting: [SETUP.md](SETUP.md).

## App
1. `pnpm tauri dev` (the first build takes about a minute)
2. Drop a `.glb` or `.gltf` file on the window, or click **Browse**.
3. Pick an output folder, then click **Bake**.

## CLI
- List modules: `cargo run -p baker-cli -- list`
- Show a module's options: `cargo run -p baker-cli -- schema ktx2`
- Bake: `cargo run -p baker-cli -- run ktx2 <input> <out-folder> '{"quality":1}'`
- MSDF atlas: `cargo run -p baker-cli -- run msdf font.ttf <out-folder> '{"mode":"mtsdf","glyph_size":48}'`
- Web modules (`modules/*/ui/*/bake.ts`) are listed and run the same way, on WebGPU in headless Chrome: `cargo run -p baker-cli -- run ocean "" <out-folder> '{"size":512}'` (generators take `""` as input). Needs Node 22.18+ on PATH (it runs the TypeScript runner directly), `pnpm install` and Chrome or Edge (`BAKER_CHROME` overrides the path; `BAKER_ROOT` the repo). The first web call starts the runner in about 2.5 s; MCP keeps it for the session. Without Node or Chrome only the Rust modules are listed.

## MCP
1. `cargo build -p baker-cli`
2. Point your MCP client at `target/debug/baker mcp` (stdio).
3. Tools: one per module (Rust and web) plus `gltf-inspect`. Calls run concurrently (web bakes queue on the one headless runner) and report `notifications/progress` when the call carries a `progressToken`. Bake logs (oracles, warnings) arrive as `notifications/message` and as a second text block of the result.
4. `notifications/cancelled` stops a bake at its next step. A web bake that ignores it for 10 s takes the runner down; the next call restarts it.
5. Closing stdin lets calls in flight finish, then the server exits.

Agents: [SETUP.md](SETUP.md#connect-an-agent-mcp) has the client config.

## Headless runner protocol
`node src/headless/runner.ts` is what the CLI/MCP spawn; other tools can drive it too. One JSON request per stdin line, one JSON line per message on stdout:
- `{"list":true}` → `{"ok":[info…]}`
- `{"run":{"id","input","out","options"}}` → `{"progress":0..1}` and `{"log":"…"}` lines, then `{"ok":report}` or `{"error":"…"}`. Runs queue.
- `{"cancel":true}` → the running bake fails with `cancelled` at its next step; after 10 s without stopping, the runner exits.
- Closing stdin finishes the queue, then stops Chrome and Vite and deletes the temp profile.

## Installer
1. Windows: `pnpm tauri build --bundles nsis`
2. macOS: `pnpm tauri build --bundles dmg`
3. The output is in `target/release/bundle/`.

## Tests
1. `cargo test --workspace` (`-- --include-ignored` adds the headless web-module tests, which need Chrome and a WebGPU GPU)
2. `pnpm test`
3. `pnpm typecheck`

## Module screens

A module's UI lives next to its crate, found by convention (no registration):

- `modules/<crate>/ui/<module-id>/Screen.vue`: the center area while its tab is open; no file falls back to the 3D viewport.
- `modules/<crate>/ui/<module-id>/Report.vue`: the inspector's "Bake" tab; no file shows the raw JSON report.

Screens take no props: read `report`, `status`, `input` from `useBaker()` and load outputs with `outUrl(file)`.
Each tab is its own context: `useBaker()` (and any composable made with `perTab()`) returns that tab's state only, so modules never share or see each other's input, options or bakes. Bakes of different modules can run at once.
Web modules run in the webview on WebGPU, with no Rust: `modules/lab/ui/<module-id>/bake.ts` default-exports `{ info, run }` (`src/utils/webModules.ts`). They get a tab, form, presets, Live and the Debug log like any module, and the CLI/MCP run them through `src/headless/runner.ts` (Vite + headless Chrome over CDP, the same `bake.ts` and `webOutputs()`). `useGpuView` draws a Screen's preview on demand. `editor: true` in a module's info marks a Screen that shows the input itself (the light baker's 3D editor), so the canvas keeps it in front when a file is dropped.
Shared pieces: `ImageCompare`, `PixelCanvas`, `Segmented`, `StatTile`, `SizeBar` (molecules), `utils/pixels.ts`, `utils/ktx2.ts`.
