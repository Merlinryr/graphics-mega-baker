# M2: glTF Report

**State:** Planned
**Goal:** Inspect any glTF/GLB and get a full report like gltf.report.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: [M7](M7_DYNAMIC_LODS.md) (stats before/after)

## Requirements
- [ ] R1: Lists scenes, nodes, meshes, primitives, materials, textures, animations, skins
- [ ] R2: Shows vertex/triangle counts, draw calls, GPU and file size per resource
- [ ] R3: Shows used extensions and validator errors/warnings
- [ ] R4: Preview of the model and of each texture
- [ ] R5: Export the report as JSON

## Verification (built right)
- [ ] V1: Counts match glTF-Validator / gltf.report on the Khronos sample models
- [ ] V2: A malformed file reports errors, never crashes

## Validation (built the right thing)
- [ ] VA1: Owner audits a production asset and needs no other tool

## Log
- 2026-12-14: Created
