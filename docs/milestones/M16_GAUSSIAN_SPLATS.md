# M16: Gaussian splat baker

**State:** Planned
**Goal:** Bake a mesh scene into 3D Gaussians and view them in a WebGPU sorter.

## Relations
- Depends on: [M14](M14_WEB_MODULES.md), [M25](M25_EDITOR_PLATFORM.md)
- Enables: none

## Requirements
- [ ] R1: Sample surfaces into Gaussians with colour from the baked lightmap
- [ ] R2: Optimise against rendered views on the GPU
- [ ] R3: Export .splat / compressed formats
- [ ] R4: Viewer with GPU radix sort at 120 Hz for 1M splats

## Verification (built right)
- [ ] V1: PSNR of splats vs mesh render above a set threshold on the test scenes
- [ ] V2: Viewer holds p95 ≤ 8.3 ms at 1M splats on the owner's GPU

## Validation (built the right thing)
- [ ] VA1: Owner ships a splat scene on the web

## Log
- 2026-12-15: Created. Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
