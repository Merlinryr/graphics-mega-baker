# M7: Dynamic LODs

**State:** Planned
**Goal:** Generate a LOD chain for a glTF mesh.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md), [M2](M2_GLTF_REPORT.md)
- Enables: none

## Requirements
- [ ] R1: Simplify meshes to target ratios or error thresholds (meshoptimizer)
- [ ] R2: Preserve UV seams, normals and borders
- [ ] R3: Export as glTF (MSFT_lod or separate files)
- [ ] R4: Preview each LOD with triangle count and switch distances
- [ ] R5: Optional impostor as the last LOD (M5)

## Verification (built right)
- [ ] V1: Each LOD hits its target triangle count within 5%
- [ ] V2: Output passes glTF-Validator

## Validation (built the right thing)
- [ ] VA1: Owner swaps LODs in a real scene; popping is acceptable

## Log
- 2026-12-14: Created
- 2026-12-14: Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
