# M2: glTF Report

**State:** In progress
**Goal:** Drop any glTF/GLB and see a live report like gltf.report, with a script console to edit the model.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: [M7](M7_DYNAMIC_LODS.md) (stats before/after)

## Requirements
- [x] R1: Lists scenes, nodes, meshes, primitives, materials, textures, animations, skins
- [x] R2: Shows vertex/triangle counts, draw calls, GPU and file size per resource
- [x] R3: Shows used extensions and validator errors/warnings
- [ ] R4: Preview of the model and of each texture
- [x] R5: Export the report as JSON
- [ ] R6: Script tab runs glTF-Transform on the model; the result replaces it and can be exported as GLB

## Verification (built right)
- [x] V1: Counts match glTF-Validator / gltf.report on the Khronos sample models
- [x] V2: A malformed file reports errors, never crashes

## Validation (built the right thing)
- [ ] VA1: Owner audits a production asset and needs no other tool

## Notes
- Not a bake module: a realtime viewer. Dropping a .gltf/.glb fills the viewport and the right-hand inspector at once, with no Bake button or output folder. The bake sidebar stays for bake modules; their report shows as an extra "Bake" inspector tab.
- Engine: Rust crate `crates/gltf-inspect`, `inspect(bytes, dir) -> Value`. It walks the glTF JSON with `serde_json` and a small GLB chunk reader, no glTF crate, so files needing Draco, meshopt or KTX2 still report. It never panics or fails; malformed files come back as `errors`. The same engine serves the app (Tauri `inspect` command), the CLI (`baker inspect <file>`) and MCP (`gltf-inspect`).
- App wiring: `useModel` is the single source of truth. It watches the dropped/browsed path, fetches the bytes through the asset protocol, and sends them to `inspect` as a raw IPC body (dir in a percent-encoded header). The viewport shows the file URL, or a blob URL after a script.
- Inspector tabs: Textures (thumbnails on a checker), Metadata (summary, extensions, per-resource tables), Validation (errors and warnings with JSON pointer paths), Script.
- R2: `vertices`/`triangles`/`draw_calls` are per scene, counted per node instance (EXT_mesh_gpu_instancing multiplies vertices and triangles, not draw calls); `upload_vertices` counts unique POSITION accessors. Mesh `bytes` = unique accessors' count × element size. Texture GPU size: RGBA8 + full mip chain, or KTX2 level sizes (estimate when supercompressed); the formula ships in the report.
- R3: owner decision: the engine stays in Rust. Structural checks only, a subset of the Khronos glTF-Validator (references, accessor/bufferView/buffer bounds, required fields, node cycles and multiple parents; warnings for unused objects, skinned meshes on non-root nodes, normal maps without tangents).
- R4: the model preview is the viewport. Texture thumbnails are sliced from the model bytes (GLB range) or resolved next to the file (external URI). KTX2 thumbnails are transcoded in the webview with three's KTX2Loader forced to RGBA32 (Basis), then drawn to a 256 px canvas; uncompressed non-RGBA8 KTX2 shows a placeholder.
- R5: `baker inspect <file>` and the MCP tool print the JSON report.
- R6: UI only (CLI/MCP don't run scripts). glTF-Transform (core, functions, extensions with ALL_EXTENSIONS, meshoptimizer) loads lazily on first run. `import { .. } from '..'` lines are rewritten into lookups and the script runs as an AsyncFunction with `document`, `io` and `logger` in scope; log output goes to the pane. The result is written with `writeBinary` and replaces the model; Reset restores the file; Export saves the GLB through the save dialog. No Draco: `draco3dgltf` only ships Node builds, so Draco-compressed files can't be scripted yet.

## Log
- 2026-12-14: Created
- 2026-12-14: Implemented. Tests: counts on a built GLB, every truncation of it reports instead of failing, malformed references and cycles become errors, KTX2 GPU size. Ran the CLI on 9 local assets (JPEG/PNG, Draco, KTX2, meshopt-free, quantized, nodes-only): all reported, none crashed.
- 2026-12-14: V1: 14 Khronos sample GLBs (Box, BoxTextured, Duck, Fox, CesiumMan, BrainStem, RiggedFigure, DamagedHelmet, Lantern, ToyCar, AnimatedMorphCube, MorphPrimitivesTest, VertexColorTest, SimpleInstancing) against glTF-Validator 2.0.0-dev.3.10: vertices, triangles, draw calls, materials, animations, error and warning counts all match. Only difference, by design: SimpleInstancing reports 3000 vertices / 1500 triangles where the validator ignores EXT_mesh_gpu_instancing (24 / 12); the unique count (24) is `upload_vertices`.
- 2026-12-14: Left: in-app check of `Report.vue` (not driven: mouse was in use), R3 decision, R4 KTX2 thumbnails, owner validation (VA1).
- 2026-12-14: Owner decision: viewer, not a bake module, with Textures/Metadata/Validation/Script tabs. Moved the engine to `crates/gltf-inspect` (CLI `inspect`, MCP tool), added the Tauri `inspect`/`write_file` commands, `useModel`, the tabbed inspector and the glTF-Transform script tab. Left: in-app check, Draco in scripts, owner validation (VA1).
