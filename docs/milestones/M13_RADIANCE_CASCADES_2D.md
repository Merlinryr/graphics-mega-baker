# M13: 2D Radiance Cascades

**State:** In progress
**Goal:** Bake 2D global illumination for sprite and UI scenes with radiance cascades.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md), [M10](M10_SDF.md)
- Enables: none

## Requirements
- [x] R1: Input: an emissive and occluder image (or layers); output: an HDR lightmap
- [x] R2: Options: cascade count, base probe spacing, ray count
- [x] R3: Live preview while editing emitters
- [x] R4: 3D world-space cascades stay out of scope until a portable runtime exists

## Verification (built right)
- [x] V1: Result matches a brute-force 2D path-traced reference within tolerance
- [x] V2: No ringing at cascade boundaries on the test scene

## Validation (built the right thing)
- [ ] VA1: Owner lights a real 2D scene with the baked result

## Log
- 2026-12-15: Checked on WebGPU (browser pane): a 256² scene (two lights, one wall) bakes in 1 s (205 ms GPU incl. pipeline compile), 5.0% mean error against the in-bake brute-force check; the Screen relights in 89 ms per edit, painting a light re-lights live, no visible ringing.
- 2026-12-15: `cascades` web module (`modules/lab/ui/cascades`). Input: one RGBA image, alpha ≥ 0.5 is solid, its RGB is linear emission × `intensity` (black solid = occluder, transparent = empty), simpler than two layers. GPU: M10's jump flood (shared `SEED`/`FLOOD`) gives the nearest solid per pixel, so every interval march is sphere-traced; then one merge pass per cascade, top first, with the bilinear fix (each of 4 child rays traced to each of the 4 upper probes' interval starts), then a bilinear gather of cascade 0. Options: cascade count (0 = auto, covers the diagonal), base spacing, base rays (×4 per cascade, interval ×4, spacing ×2). Base interval = 4 × spacing: error vs brute force on the V1 scene 11.7% at 1×, 6.0% at 2×, 4.2% at 4×. Output: Radiance `.hdr` (RGBE, flat scanlines; three.js RGBELoader / Babylon / stb read it, no PNG alpha premultiply problem, no new encoder dependency) + a tonemapped PNG. Live: the Screen paints lights / walls / erase and re-lights on the GPU per stroke; with Live on, stroke end re-bakes the files from the painted scene (also written as `cascades.scene.png`). Every bake logs a brute-force spot check (16 px × 256 rays). Oracle (CPU port of the merge): 32² scene with light + wall, 4.2% mean error vs 2048-ray brute force; V2: 64² open light, radial falloff never rises > 2% across the cascade boundaries (worst +0.8%). WGSL validated with naga; not yet run in the app. Open: GPU run in the app (timings), VA1, slicing for >1024² scenes, light slightly brighter at image edges (clamped bilinear probes).
- 2026-12-14: Created. Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
