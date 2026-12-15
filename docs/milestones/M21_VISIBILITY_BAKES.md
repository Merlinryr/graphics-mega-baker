# M21: Visibility bakes

**State:** In progress
**Goal:** Precomputed visibility for web scenes without GPU occlusion queries.

## Relations
- Depends on: [M8](M8_LIGHT_BAKER.md)
- Enables: none

## Requirements
- [x] R1: Cell grid and PVS from the light baker's BVH
- [x] R2: Occluder proxies simplified from the scene (not guaranteed inside their source)
- [x] R3: Debug view: visible set from the camera cell

## Verification (built right)
- [ ] V1: No object visible in a reference render is missing from its cell's PVS (every bake checks it; passes on one toy scene, with the same tracer as the PVS)

## Validation (built the right thing)
- [ ] VA1: Owner cuts draw calls in a real scene

## Log
- 2026-12-15: Built the web module `visibility` (Geometry group, pipeline stage 5). Objects = mesh nodes (instances included). Cubic cells, `cells` along the longest side. PVS on the GPU with the shared `buildBvh` + `BVH_TRACE` over the full scene: `rays` per cell, each from a fresh random point in the cell in a random direction; objects whose box is within `margin` cells are always in. Outputs: `pvs.bin` (u32 bitset per cell), `visibility.json` (grid, object ids and names, layouts), `visibility.glb` (the input with `extras.visibility` = object id, which GLTFLoader puts in `userData`) and `occluders.glb` (objects ≥ `occluder_size` of the scene, positions only, meshopt-simplified to `occluder_ratio`). Proxies are for a runtime occlusion pass only, never for the PVS: meshopt can grow them past their source. V1: every bake renders `checks` reference ID cube maps (6 × 128² rays) from random points and reports objects they see that the cell's PVS lacks. Test room (ground, a full-height wall, 3 boxes each side), 8×2×8 cells, 32,768 rays: 64 renders, 0 missed, 329 ms GPU, a left ground cell sees 5/8. The check does catch undersampling: 256 rays, no margin, 32 cells → 92 misses. The Screen shows the scene with the chosen cell's box; objects outside its set are ghosted or culled; "camera cell" snaps to the camera. Occluders checked: each proxy's bounds equal its source's (ground and wall kept as their 2 large faces). A camera outside the grid has no set (the Screen says so; a runtime draws everything). `cells` max 64 (dispatch limit on cells). Tests: `visibility/grid.test.ts`. Open: a real scene (VA1), conservative (inner) proxies, cell grid limited to an area of interest instead of the scene box.
- 2026-12-15: Created. Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
