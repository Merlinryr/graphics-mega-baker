# M21: Visibility bakes

**State:** Planned
**Goal:** Precomputed visibility for web scenes without GPU occlusion queries.

## Relations
- Depends on: [M8](M8_LIGHT_BAKER.md)
- Enables: none

## Requirements
- [ ] R1: Cell grid and PVS from the light baker's BVH
- [ ] R2: Occluder proxies simplified from the scene
- [ ] R3: Debug view: visible set from the camera cell

## Verification (built right)
- [ ] V1: No object visible in a reference render is missing from its cell's PVS

## Validation (built the right thing)
- [ ] VA1: Owner cuts draw calls in a real scene

## Log
- 2026-12-15: Created. Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
