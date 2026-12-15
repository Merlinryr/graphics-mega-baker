# M7: Dynamic LODs

**State:** In progress
**Goal:** Generate a LOD chain for a glTF mesh.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md), [M2](M2_GLTF_REPORT.md)
- Enables: none

## Requirements
- [x] R1: Simplify meshes to target ratios or error thresholds (meshoptimizer)
- [x] R2: Preserve UV seams, normals and borders
- [x] R3: Export as glTF (MSFT_lod or separate files) (separate files + `lods.json` with MSFT_screencoverage values; no single MSFT_lod file yet)
- [x] R4: Preview each LOD with triangle count and switch distances
- [ ] R5: Optional impostor as the last LOD (M5)

## Verification (built right)
- [x] V1: Each LOD hits its target triangle count within 5% (unit test on a grid; in app 4/4 levels on a 147k-triangle sphere)
- [ ] V2: Output passes glTF-Validator

## Validation (built the right thing)
- [ ] VA1: Owner swaps LODs in a real scene; popping is acceptable

## Log
- 2026-12-15: `lods` web module (`modules/lab/ui/lods`): glTF-Transform `weld` + `simplify` (meshoptimizer), each level from the base at ratio^i, error cap and border lock. Switch distance = error × 1080 / (2 tan 30° × pixels); MSFT_screencoverage from the bounding sphere. Screen previews each level with its counts. 147k triangles → 4 levels in 0.34 s. Open: R5 waits on M5; V2 not run (no glTF-Validator in the app).
- 2026-12-14: Created
- 2026-12-14: Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
