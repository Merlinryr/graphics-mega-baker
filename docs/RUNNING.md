# Running

Run every command from the repo root. Needs Rust, Node and pnpm.

## Setup
1. `pnpm install`

## App
1. `pnpm tauri dev` (the first build takes about a minute)
2. Drop a `.glb` or `.gltf` file on the window, or click **Browse**.
3. Pick an output folder, then click **Bake**.

## CLI
- List modules: `cargo run -p baker-cli -- list`
- Show a module's options: `cargo run -p baker-cli -- schema ktx2`
- Bake: `cargo run -p baker-cli -- run ktx2 <input> <out-folder> '{"quality":1}'`
- MSDF atlas: `cargo run -p baker-cli -- run msdf font.ttf <out-folder> '{"mode":"mtsdf","glyph_size":48}'`

## MCP
1. `cargo build -p baker-cli`
2. Point your MCP client at `target/debug/baker mcp` (stdio).

## Installer
1. Windows: `pnpm tauri build --bundles nsis`
2. macOS: `pnpm tauri build --bundles dmg`
3. The output is in `target/release/bundle/`.

## Tests
1. `cargo test --workspace`
2. `pnpm test`
3. `pnpm typecheck`

## Module screens

A module's UI lives next to its crate, found by convention (no registration):

- `modules/<crate>/ui/<module-id>/Screen.vue`: the center area while its tab is open; no file falls back to the 3D viewport.
- `modules/<crate>/ui/<module-id>/Report.vue`: the inspector's "Bake" tab; no file shows the raw JSON report.

Screens take no props: read `report`, `status`, `input` from `useBaker()` and load outputs with `outUrl(file)`.
Each tab is its own context: `useBaker()` (and any composable made with `perTab()`) returns that tab's state only, so modules never share or see each other's input, options or bakes. Bakes of different modules can run at once.
Shared pieces: `ImageCompare`, `PixelCanvas`, `Segmented`, `StatTile`, `SizeBar` (molecules), `utils/pixels.ts`, `utils/ktx2.ts`.
