# M8: Light Baker

**State:** Planned
**Goal:** Bake lighting for a glTF scene: AO, lightmaps/GI, light probes and spherical harmonics.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md), [M3](M3_KTX2_CONVERSION.md), [M12](M12_LUTS_NOISE.md)
- Enables: none

## Requirements
- [ ] R1: Ambient occlusion baked to texture (per-vertex optional)
- [ ] R2: Lightmap UV generation (xatlas) when missing
- [ ] R3: GPU path-traced GI lightmaps, HDR output
- [ ] R4: Light probe grid placement and bake
- [ ] R5: L2 spherical harmonics per probe and from an environment map
- [ ] R6: Progressive preview while baking, cancelable
- [ ] R7: Reflection probes: prefiltered GGX cubemaps with box-projection bounds

## Verification (built right)
- [ ] V1: SH of a uniform white environment gives the analytic result
- [ ] V2: AO of a known test scene matches a reference render within tolerance
- [ ] V3: Lightmaps have no seams or leaks on the test scene

## Validation (built the right thing)
- [ ] VA1: Owner bakes a real scene; lit result matches their reference look

## Log
- 2026-12-14: Created
- 2026-12-14: Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
