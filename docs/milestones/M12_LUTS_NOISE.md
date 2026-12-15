# M12: LUTs and Noise

**State:** In progress
**Goal:** Bake the lookup tables and noise textures that shaders need.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: [M8](M8_LIGHT_BAKER.md) (BRDF LUT for reflection probes)

## Requirements
- [ ] R1: BRDF integration LUT, single-scatter and multi-scatter
- [ ] R2: LTC tables for area lights
- [ ] R3: Sky and atmosphere LUTs (transmittance, multi-scattering)
- [ ] R4: Spatiotemporal blue noise, 2D and 3D
- [ ] R5: Tileable 3D noise for clouds (Perlin-Worley)
- [ ] R6: Color-grading 3D LUT from a .cube file or a reference image pair
- [ ] R7: Output format and bit depth per table

## Verification (built right)
- [ ] V1: The BRDF LUT matches a published reference within tolerance
- [ ] V2: Noise textures tile with no visible seams; blue noise passes a spectrum check

## Validation (built the right thing)
- [ ] VA1: Owner drops the LUTs into a real shader with no changes

## Log
- 2026-12-15: `brdf` web module: GGX split-sum + Charlie sheen LUT (PNG + RGBA32F) with a white-furnace E_avg plot for multi-scatter compensation; R1 is single-scatter plus the E_avg data, V1 not yet compared to a reference. `bluenoise` web module: void-and-cluster with a spectrum view and R2-shifted temporal frames (not true STBN, so R4 stays open).
- 2026-12-14: Created. Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
