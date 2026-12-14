# M10: Distance Fields

**State:** Planned
**Goal:** Bake 2D and 3D signed distance fields from images and meshes.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: [M13](M13_RADIANCE_CASCADES_2D.md)

## Requirements
- [ ] R1: 2D SDF from a mask image, via jump flooding on the GPU
- [ ] R2: 3D SDF volume from a closed or open mesh, with resolution and padding options
- [ ] R3: Output as a PNG/EXR, a KTX2 3D texture, or raw data plus JSON bounds
- [ ] R4: Preview with a slice view and a ray-marched view

## Verification (built right)
- [ ] V1: Distances of a sphere and a box match their analytic SDFs within one voxel
- [ ] V2: GPU result matches a CPU brute-force reference on small inputs

## Validation (built the right thing)
- [ ] VA1: Owner uses a baked SDF for soft shadows or AO in a real scene

## Log
- 2026-12-14: Created. Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
