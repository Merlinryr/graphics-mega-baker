# M13: 2D Radiance Cascades

**State:** Planned
**Goal:** Bake 2D global illumination for sprite and UI scenes with radiance cascades.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md), [M10](M10_SDF.md)
- Enables: none

## Requirements
- [ ] R1: Input: an emissive and occluder image (or layers); output: an HDR lightmap
- [ ] R2: Options: cascade count, base probe spacing, ray count
- [ ] R3: Live preview while editing emitters
- [ ] R4: 3D world-space cascades stay out of scope until a portable runtime exists

## Verification (built right)
- [ ] V1: Result matches a brute-force 2D path-traced reference within tolerance
- [ ] V2: No ringing at cascade boundaries on the test scene

## Validation (built the right thing)
- [ ] VA1: Owner lights a real 2D scene with the baked result

## Log
- 2026-12-14: Created. Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
