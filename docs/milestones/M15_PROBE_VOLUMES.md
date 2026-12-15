# M15: Probe volumes with visibility

**State:** In progress
**Goal:** Leak-free irradiance probe grids for web runtimes, from the light baker's tracer.

## Relations
- Depends on: [M8](M8_LIGHT_BAKER.md), [M14](M14_WEB_MODULES.md)
- Enables: none

## Requirements
- [x] R1: Octahedral irradiance and depth-moment atlases per probe (DDGI layout)
- [x] R2: Probe relocation out of geometry and inactive-probe classification
- [ ] R3: Bounds and density edited in the 3D editor (M25)
- [x] R4: KTX2 or float bin output plus a three.js / WebGPU sampling snippet

## Verification (built right)
- [x] V1: A probe in an open sky matches the sky oracle within 3%
- [x] V2: A thin wall shows no leak in the test room at default density

## Validation (built the right thing)
- [ ] VA1: Owner lights a real scene with the probe volume and no lightmap

## Log
- 2026-12-15: `probes` web module (`modules/lab/ui/probes`): DDGI in the RTXGI layout. Probes at cell centres over the scene AABB, `density` along the longest axis (R3 out of scope: no bounds editing, logged per bake). Rays traced on the GPU with the light baker's BVH (`bvhTrace.ts`), hits shaded with direct sun (shadow ray) + the previous pass's volume, so N passes = N bounces; blending on the CPU (`ddgi.ts`): 6×6 irradiance (E/π, cosine) and 14×14 depth moments (cos⁵⁰, distance / 1.5·|spacing|) per probe, 1-texel octahedral borders (RTXGI copy rules), 3 relocation passes (backface ratio > 0.25, min frontface, 0.45-spacing ellipsoid) and classification. Output: three f32 atlases (.bin), `probes.json`, `probes.wgsl` (the sampler the bake itself uses, read hooks for textures or buffers) and `probes.tsl.ts` (the Screen's sampler). Two in-bake oracles: a probe above the scene vs sky quadrature, and 256 WGSL samples vs the CPU `sampleVolume`. Tests: V1 open-sky probe within 3% of quadrature at every texel (1024 rays); V2 a 2 cm wall between probe columns leaks <0.005 with Chebyshev vs >0.03 without; relocation out of a slab; border = source; oct round trip. Screen: example room (thin wall, roof, block) baked in-app until a bake exists; probes / flat sky / indirect only, probe spheres (irradiance, offsets, red = inactive), horizontal slice, visibility toggle. WGSL kernels validated with naga; not yet run on WebGPU. Open: GPU run, TSL viewer and `emissiveNode = diffuseColor × E/π` unverified, albedo from base colour factor only (no textures), f32 not half/EXR, 6×6 is coarse at a hard horizon (≤13% between texel centres), VA1.
- 2026-12-15: Created. Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
