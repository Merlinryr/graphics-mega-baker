# M9: Mesh Maps

**State:** Planned
**Goal:** Bake surface detail from a high-poly mesh onto a low-poly mesh's textures.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: [M3](M3_KTX2_CONVERSION.md) (compressed outputs)

## Requirements
- [ ] R1: High → low bake with an auto cage and an editable ray distance
- [ ] R2: Maps: tangent-space normal, height, AO, bent normal, curvature, thickness, ID
- [ ] R3: Relaxed cone map for POM and per-vertex curvature for silhouette POM
- [ ] R4: Normals use the MikkTSpace tangent basis
- [ ] R5: Edge padding (dilation) on every map
- [ ] R6: Preview the low-poly mesh with POM and silhouette POM on

## Verification (built right)
- [ ] V1: The normal map of a known test pair matches a reference bake (e.g. Blender) within tolerance
- [ ] V2: No seams visible in the preview at UV chart borders

## Validation (built the right thing)
- [ ] VA1: Owner bakes a real asset; the low-poly mesh with POM reads as the high-poly mesh

## Log
- 2026-12-14: Created. Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
