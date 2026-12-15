# M26: Headless WebGPU runner

**State:** In progress
**Goal:** Run web modules from the CLI and MCP, so agents can use them.

## Relations
- Depends on: [M14](M14_WEB_MODULES.md)
- Enables: none

## Requirements
- [x] R1: Headless WebGPU (Dawn or wgpu) host that loads the same bake.ts modules
- [x] R2: CLI and MCP list web modules next to Rust ones
- [ ] R3: Byte parity between UI and CLI outputs (output files match for all 6 modules checked; reports differ in timing keys)

## Verification (built right)
- [ ] V1: The UI and the CLI produce identical bytes for every web module

## Validation (built the right thing)
- [ ] VA1: An agent bakes a lightmap over MCP

## Log
- 2026-12-15: Install and agent setup written: [SETUP.md](../SETUP.md) (prerequisites, release build, MCP client config, environment variables, troubleshooting). Release CLI checked: lists 20 modules and bakes a web module.
- 2026-12-15: Long bakes over MCP. Tool calls run on their own threads, so pings, other calls and `notifications/cancelled` are read while a bake runs. Progress: the page streams `{progress}` and `{log}` lines through a CDP binding; the server sends throttled, increasing `notifications/progress` (with a progressToken) and `notifications/message`, and returns the log in the result. Cancel: forwarded to the page (fails at the next `step`, ~0.4 s on lightbaker); a bake that ignores it for 10 s makes the runner stop its own Chrome and exit (killing Node from Rust orphaned Chrome on Windows), and the next call restarts it. Startup failures (no runner, no Chrome) now reach the agent in the error text. Every web module ran headless: the 8 glTF modules on a generated 20,480-triangle sphere with a spin animation (their oracles pass: BVH 0/256, sky irradiance 0.04%, probe volume 0/256), the 4 image modules on a PNG, the 5 generators. Tests: `mcp_cancels_a_call_in_flight`, and (ignored, need Chrome) progress/log streaming and cancel-then-serve.
- 2026-12-15: brdf is deterministic: each slice summed its samples from 0 and added the subtotal to `acc`, so timing-sized slices changed the float grouping. The shader now continues the running sum from `acc` (one sample-by-sample chain). 3 CLI runs (14 and 15 dispatches) and 2 browser-pane runs give identical PNG and RGBA32F bytes; energy lost at roughness 1 unchanged (58.7%).
- 2026-12-15: Built. `src/headless/runner.ts` (Node, no new dependency): starts Vite on a free port with two middlewares (read the input and its siblings, write into the output folder only), launches Chrome/Edge `--headless=new` with a throwaway profile, and drives `src/headless/page.ts` over raw CDP. One JSON request per stdin line (`list`, `run`), one reply per stdout line, bake logs on stderr. Headless Chrome 158 gets the hardware adapter (nvidia lovelace) with no flags. The page stubs `__TAURI_INTERNALS__`, applies schema defaults like the UI and writes through `webOutputs()`, now shared with `useBaker`, so report and files come from one definition. The Rust CLI/MCP (`crates/cli`) list web modules after the Rust ones, resolve presets (`baker_core::with_preset`, now public), and keep one runner per process; MCP tools of generators need no `input`. Cost: ~2.5 s to start, then the bake itself (flowmap 128² in 30 ms); Rust-only commands (`schema ktx2`…) never start it. If Chrome dies the runner exits, the call errors and the next one restarts it. Without Node or Chrome, `list` shows the Rust modules and a stderr note. Gotcha: Vite calls `process.exit` when stdin ends, which skipped cleanup and leaked Chrome profiles; the runner removes that hook. Parity (V1, partial): headless Chrome 158 vs the browser pane (Chrome 156, the app's own Vite server), same GPU, default options: every output file is byte-identical for bluenoise, cloudnoise, flowmap, ocean and conemap (with an input PNG). Reports differ only in timing keys (`ms`, `gpu_ms`; checked by diffing two CLI runs of the five generators), so report bytes never match. brdf's outputs differ, and differ run to run within one browser too; likely cause (not confirmed): `sliced()` sizes slices from GPU timing and brdf sums samples across slices, so the float grouping changes. CLI vs MCP: identical bytes (`web_module_cli_and_mcp_give_identical_bytes`, ignored by default as it needs Chrome). Open: R3/V1 against the WebView2 app itself, timing keys out of the report (or a parity check that ignores them) and for the input-heavy modules (glTF ones), VA1.
- 2026-12-15: Created. Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
