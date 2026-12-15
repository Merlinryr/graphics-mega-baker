# M1: Core Shell

**State:** In progress
**Goal:** A lightweight desktop app (macOS + Windows) with a 60fps WebGPU viewport and a module system every baker plugs into.

## Relations
- Depends on: none
- Enables: [M2](M2_GLTF_REPORT.md), [M3](M3_KTX2_CONVERSION.md), [M4](M4_MSDF_GLYPHS.md), [M5](M5_OCTAHEDRAL_IMPOSTORS.md), [M6](M6_ACTIVE_FRAME.md), [M7](M7_DYNAMIC_LODS.md), [M8](M8_LIGHT_BAKER.md), [M9](M9_MESH_MAPS.md), [M10](M10_SDF.md), [M11](M11_VAT.md), [M12](M12_LUTS_NOISE.md), [M13](M13_RADIANCE_CASCADES_2D.md)

## Requirements
- [x] R1: Tauri 2 shell: Rust backend, TS + Vue frontend, UnoCSS, shadcn-vue components
- [x] R2: All config lives in `/config`; tokens come from `docs/design-rules/tokens.json`
- [x] R3: A module is one Rust crate + one frontend folder, registered in one list; adding one touches no core file but that list
- [x] R4: Each module declares: inputs, options, a bake command, outputs
- [x] R5: WebGPU viewport loads a glTF/GLB and orbits it at 60fps
- [x] R6: Heavy work runs in Rust off the UI thread, with progress and cancel
- [x] R7: Drag-and-drop input, export to a chosen folder
- [ ] R8: Builds and runs on macOS and Windows
- [x] R9: Every bake is a pure function of input + options; options are a JSON Schema, output is files + a JSON report
- [x] R10: Every module runs the same from the UI, a headless CLI and an MCP tool

## Verification (built right)
- [x] V1: `cargo test` and frontend tests pass on macOS and Windows CI
- [x] V2: Viewport frame time stays ≤16.7 ms on a 100k-tri glTF (in-app frame stats)
- [x] V3: A dummy module added by touching only the registry shows up and runs
- [x] V4: Installer size and idle RAM recorded; target < 20 MB installer
- [x] V5: Cancelling a bake frees the UI within 100 ms
- [x] V6: Same input + options + seed give byte-identical output from the UI, the CLI and MCP

## Validation (built the right thing)
- [ ] VA1: Owner opens a real project asset on both OSes; UI feels instant and clean

## Notes
- Layout: `crates/core` (contract), `crates/registry` (the one list: its `Cargo.toml` + `MODULES`), `crates/cli` (`baker list | schema | run | mcp`), `modules/<id>/` (crate + `ui/Report.vue`, found by glob), `src-tauri` (thin commands).
- R1: atoms are real shadcn-vue components (button, input, switch, progress, native-select) added with its CLI. `components.json` existed only for the CLI run, so R2 holds; `DESIGN.md` has the add-a-component recipe. Tokens use shadcn's semantic names. UnoCSS scans `.ts` too (cva variants), and CSS minification is off because the minifier merged rules into `:is()` and broke `pr-9` vs `px-3`.
- Design rules: `tokens.json` values and `DESIGN.md` style are M1 placeholders, not a decided design.
- Asset protocol scope is `**` so any dropped file can be previewed; narrow it if the app ever loads remote content.
- R2 exception: `src-tauri/tauri.conf.json` stays next to its crate; Tauri's build script and CLI require it there.
- R10 vs rendering: the CLI and MCP have no webview, so a rendering bake that must also run headless needs WebGPU on the Rust side (`wgpu`), not the three.js viewport. Recorded in M5 R5. 2026-12-15: solved without `wgpu`: the CLI/MCP run web modules in headless Chrome ([M26](M26_HEADLESS_WEBGPU.md)).
- CSP needs `'unsafe-eval'`: the Draco and Basis decoders (Emscripten embind) build functions at runtime. Everything else is locked to `'self'`.
- MCP: stdio, tools/list + tools/call. 2026-12-15: progress notifications, log messages, concurrent calls and cancel added ([M26](M26_HEADLESS_WEBGPU.md)).

## Log
- 2026-12-14: Created
- 2026-12-14: Decision: all rendering in-app with WebGPU; outputs target WebGPU/WebGL runtimes
- 2026-12-14: Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
- 2026-12-14: Implemented on Windows. `cargo test --workspace`, vitest, vue-tsc and clippy pass locally.
- 2026-12-14: V2: 101,760-tri generated sphere at 8.3 ms/frame (120 Hz display cap), 0.4 ms CPU, WebGPU backend, steady while orbiting. A real Draco + KTX2 asset (39k tris) also loads at 8.3 ms in the release build.
- 2026-12-14: V3: throwaway `echo` module added by touching only `crates/registry`; it showed in `baker list` and ran. Removed afterwards.
- 2026-12-14: V4 (Windows): NSIS installer 1.92 MiB. Idle RAM ~482 MB working set across 7 processes (app 29 MB, WebView2 GPU process 177 MB). The viewport renders every frame even when idle; render-on-change would cut this.
- 2026-12-14: V5: Rust test cancels a running bake in < 100 ms; in the app, Cancel returns to "Cancelled." within 100 ms. Holds only while a module calls `ctx.step` at least every ~50 ms; the dummy caps its step there.
- 2026-12-14: MCP checked over real stdio with the `baker mcp` binary (initialize, tools/list, tools/call, unknown method).
- 2026-12-14: R7: export to a chosen folder verified. An OS drop from Downloads populated Input during the first run (owner's drop, not driven by Claude); owner to confirm.
- 2026-12-14: V6: test hashes outputs from `Module::run` (the UI path), the CLI and MCP `tools/call`; byte-identical.
- 2026-12-14: R1: swapped hand-written atoms for shadcn-vue CLI components; checked in the app (form, bake progress, cancel). Installer now 1.94 MiB.
- 2026-12-14: R7 confirmed by the owner (OS drop from Downloads). R11/R12 moved to [M5](M5_OCTAHEDRAL_IMPOSTORS.md) (R5, R6), the first rendering bake; they apply to every later rendering module.
- 2026-12-14: V1: CI run 49316270710 green on macos-latest and windows-latest (typecheck, vitest, build, cargo test, installer). R8: builds on both; running on macOS not yet seen.
- 2026-12-14: Left: run the app on macOS (R8) and owner validation (VA1). WebGPU on macOS depends on the WKWebView version.
