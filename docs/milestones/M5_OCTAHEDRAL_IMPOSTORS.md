# M5: Octahedral Impostors

**State:** Planned
**Goal:** Bake a mesh into a single `OCTIM_octahedral_impostor` `.glb` (port of [octim-baker](https://github.com/Merlinryr/octim-baker)).

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: [M7](M7_DYNAMIC_LODS.md) (impostor as last LOD)

## Requirements
- [ ] R1: Port the `octim` Python core (atlas packing, `.glb` writer, spec checker) to Rust; views are rendered in-app instead of in Blender/Cycles
- [ ] R2: Options: views per side, view size, hemi or full layout, samples, alpha cutoff, image format (PNG, WebP, KTX2)
- [ ] R3: Per view: colour + alpha, normal + depth, and 8 silhouette strips
- [ ] R4: Live preview with `octim-web` next to the real mesh
- [ ] R5: (from M1 R11) The bake renders in-app with WebGPU; no external renderer (Blender, Cycles) is needed. It must also run headless from the CLI and MCP, so it renders through Rust-side WebGPU (`wgpu`), not the three.js viewport.
- [ ] R6: (from M1 R12) Outputs target WebGPU/WebGL runtimes (glTF/GLB, KTX2, web-decodable video)

## Verification (built right)
- [ ] V1: Output passes octim's spec checker and loads in `octim-web` (WebGPU, WebGL2, three.js plugin)
- [ ] V2: Impostor and mesh silhouettes line up from any angle in the preview

## Validation (built the right thing)
- [ ] VA1: Owner drops the impostor into a real scene; transitions look right

## Log
- 2026-12-14: Created
- 2026-12-14: Source set to octim-baker
- 2026-12-14: Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
- 2026-12-14: Decision: all rendering in-app with WebGPU; outputs target WebGPU/WebGL runtimes
