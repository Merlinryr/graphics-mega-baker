# M14: Web Modules, Cone Maps and Frame Budget

**State:** In progress
**Goal:** Bake on WebGPU inside the webview, without Rust, and keep the whole app inside a 120 Hz frame budget.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: [M10](M10_SDF.md), [M12](M12_LUTS_NOISE.md), [M13](M13_RADIANCE_CASCADES_2D.md)

## Requirements
- [x] R1: Web module contract (`info` + `run`), same report and files as a Rust bake
- [x] R2: Cone step maps (Dummer 2006) from a height map, sliced across frames, with a relief preview and cone-vs-linear step heatmaps
- [x] R3: Frame HUD in the header and on-demand rendering in the 3D viewport
- [x] R4: Command palette (`Ctrl K`) and `Alt+1…9` tab jumps
- [x] R5: Relaxed cone maps (Policarpo & Oliveira)
- [x] R6: Web modules in the CLI/MCP through a headless WebGPU runner ([M26](M26_HEADLESS_WEBGPU.md))

## Verification (built right)
- [x] V1: Unit tests for JFA steps and error check, void-and-cluster ranks and spectrum, frame stats
- [ ] V2: In app on a 120 Hz display, 0 missed vsyncs while each module bakes at its maximum size. 2026-12-15: 0 for `conemap` 512², `brdf` 512²×8192, `bluenoise` 128²; 2 for `sdf` 4096² (whole-image flood passes and the 16 M-px CPU encode are not sliced yet)

## Validation (built the right thing)
- [ ] VA1: Owner uses a cone map in a real WebGPU material

## Log
- 2026-12-15: `conemap` `relaxed` option: only taller texels on a slope falling away from the apex bound the cone (where a ray can leave the surface again); the preview bisects the one overshoot. Shared with `meshmaps`.
- 2026-12-15: `directional`: UV texture output (lightbaker rasteriser), PLY in/out (`src/utils/ply.ts`), geometry panel, labelled draggable wipe with a `source` side, baked-map panels, GLSL/WGSL export. Live by default (`live` on module info): cached scene + BVH and 64 → 256 → full ray levels streamed in place; a re-bake shows its first preview in ~90 ms on 21 k triangles.
- 2026-12-15: `directional` added: per-vertex directional visibility/thickness → Axis 6 + SH L2 vertex attributes, with error against held-out rays and an open-point oracle. Two GPU passes (one thread per ray, then a per-vertex reduce): 41 M rays in 1.85 s. Shared `src/utils/bvhTrace.ts` (WGSL traversal) and `src/utils/gltfIo.ts` (loader).
- 2026-12-15: `lightbaker` added: shared BVH (`src/utils/bvh.ts`), SH math (`src/utils/sh.ts`), `editor` flag on module info, `useViewport` exposes scene/model/invalidate and loads a URL set before mount.
- 2026-12-15: Created with the `sdf`, `conemap`, `bluenoise` and `brdf` web modules.
