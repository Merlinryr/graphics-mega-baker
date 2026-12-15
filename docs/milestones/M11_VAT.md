# M11: Vertex Animation Textures

**State:** In progress
**Goal:** Bake skinned and simulated animation into textures for instanced playback, plus pivot data for foliage.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: none

## Requirements
- [x] R1: Per-vertex mode: positions and normals per frame, for any animated glTF
- [x] R2: Per-bone mode: bone matrices per frame, shared by meshes with the same skeleton
- [x] R3: Several animation clips in one texture, with a JSON table of clip ranges
- [x] R4: Pivot painting: per-vertex pivots and hierarchy depth stored in UVs or a texture
- [x] R5: Preview of many instances, each playing a different clip

## Verification (built right)
- [x] V1: Played-back vertex positions match the source animation within tolerance
- [x] V2: Texture size limits are checked and reported before baking

## Validation (built the right thing)
- [ ] VA1: Owner renders a crowd from one draw call in a real project

## Log
- 2026-12-15: Checked on WebGPU (browser pane): a 2-bone skinned column with `bend` and `twist` clips bakes in both modes (vertex 423×92 in 70 ms, bone 6×92 in 7 ms); the Screen draws 100 instances in one draw call, each on its own clip and phase, lit by the baked normals.
- 2026-12-15: `vat` web module (`modules/lab/ui/vat`). three's GLTFLoader + AnimationMixer sample every clip on the CPU at `fps` (LoopOnce, clamped, both ends kept); clips packed back to back with a JSON clip table (start, frames, fps, duration). `vertex` mode: object-space position + normal per vertex per frame via `getVertexPosition` (skin, morphs, node TRS), wrapped over several rows when wider than `max_size`; `bone` mode: skin matrix rows per bone per frame (3 texels) for meshes sharing the first skeleton, played back on bind-space geometry. Output: `vat.glb` (merged rest mesh, TEXCOORD_1 = texel lookup, TEXCOORD_2/3 = pivot + hierarchy depth, R4), `vat_position/normal.exr` or `vat_bones.exr`, `vat.json`. Format: half-float ZIP EXR (float optional) via three's EXRExporter, not range-remapped PNG: 8-bit PNG needs two textures per stream to reach usable precision, EXR loads in three/Babylon/Unity/Houdini as is. V2: size checked against `max_size` (8192 default) before sampling. Preview: 100 instances, one draw call (`mesh.count`), TSL `textureLoad` per instance clip. Oracles: vertex playback from the decoded half EXR vs a fresh-mixer source sample, max 1.6e-3 on a 3-unit rig; bone playback vs source skinning, max 6e-8. Open: R5 not yet seen running in the app, frame interpolation, Draco/KTX2 inputs, source materials (one plain material), VA1.
- 2026-12-14: Created. Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
