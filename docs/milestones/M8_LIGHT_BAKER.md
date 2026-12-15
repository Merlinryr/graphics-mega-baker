# M8: Light Baker

**State:** In progress
**Goal:** Bake lighting for a glTF scene: AO, lightmaps/GI, light probes and spherical harmonics.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md), [M3](M3_KTX2_CONVERSION.md), [M12](M12_LUTS_NOISE.md)
- Enables: none

## Requirements
- [ ] R1: Ambient occlusion baked to texture (per-vertex optional)
- [ ] R2: Lightmap UV generation (xatlas) when missing
- [ ] R3: GPU path-traced GI lightmaps, HDR output
- [x] R4: Light probe grid placement and bake (cell-centred grid over the scene bounds; no relocation yet, see M15)
- [ ] R5: L2 spherical harmonics per probe and from an environment map
- [ ] R6: Progressive preview while baking, cancelable (cancelable and frame-sliced; no progressive preview yet)
- [ ] R7: Reflection probes: prefiltered GGX cubemaps with box-projection bounds

## Verification (built right)
- [x] V1: SH of a uniform white environment gives the analytic result
- [ ] V2: AO of a known test scene matches a reference render within tolerance
- [ ] V3: Lightmaps have no seams or leaks on the test scene

## Validation (built the right thing)
- [ ] VA1: Owner bakes a real scene; lit result matches their reference look

## Log
- 2026-12-15: `auto` UV now falls back to TEXCOORD_0 when it is a non-overlapping 0–1 atlas (checked per bake, ≤1% shared texels). Owner's 548k-triangle photogrammetry gnome at 2048² × 256 rays: 2.83M texels, overlap 0.01%, 0/256 ray mismatches, 0.15% sky error, 487 s GPU. Bake yields switched to MessageChannel because WebView2 throttles timers in a hidden window (Tauri's `backgroundThrottling` is unsupported on Windows).
- 2026-12-15: 25.6k-triangle torus on its own TEXCOORD_1 at 2048² × 256 rays: 16.3 s GPU, 0/256 ray mismatches, 0.04% sky error (the earlier 2.49% was a sun-tint bias, now fixed). L1 sun ringing is corrected per texel against exact traced irradiance. ~10 missed frames during CPU setup (gather, BVH top split, 2048² buffers); GPU passes hold 120 Hz.
- 2026-12-15: `lightbaker` web module (`modules/lab/ui/lightbaker`): WebGPU BVH path tracer (sun cone, sky, one bounce) → SH L1 lightmap (float bin + preview PNG + GLB with TEXCOORD_1) and SH L2 probe grid, with a 3D editor. Oracles per bake: 0/256 GPU-vs-CPU ray mismatches and 2.49% sky irradiance error on the test room. R2 is a per-triangle fallback, not xatlas; R3 is HDR float but one bounce only. Next: [M15](M15_PROBE_VOLUMES.md), [M24](M24_INVENTIONS_LAB.md). Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
- 2026-12-14: Created
- 2026-12-14: Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
