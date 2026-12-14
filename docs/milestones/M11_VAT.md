# M11: Vertex Animation Textures

**State:** Planned
**Goal:** Bake skinned and simulated animation into textures for instanced playback, plus pivot data for foliage.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: none

## Requirements
- [ ] R1: Per-vertex mode: positions and normals per frame, for any animated glTF
- [ ] R2: Per-bone mode: bone matrices per frame, shared by meshes with the same skeleton
- [ ] R3: Several animation clips in one texture, with a JSON table of clip ranges
- [ ] R4: Pivot painting: per-vertex pivots and hierarchy depth stored in UVs or a texture
- [ ] R5: Preview of many instances, each playing a different clip

## Verification (built right)
- [ ] V1: Played-back vertex positions match the source animation within tolerance
- [ ] V2: Texture size limits are checked and reported before baking

## Validation (built the right thing)
- [ ] VA1: Owner renders a crowd from one draw call in a real project

## Log
- 2026-12-14: Created. Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
