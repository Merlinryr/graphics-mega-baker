# M9: Mesh Maps

**State:** In progress
**Goal:** Bake surface detail from a high-poly mesh onto a low-poly mesh's textures.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: [M3](M3_KTX2_CONVERSION.md) (compressed outputs)

## Requirements
- [x] R1: High → low bake with an auto cage and an editable ray distance
- [x] R2: Maps: tangent-space normal, height, AO, bent normal, curvature, thickness, ID
- [x] R3: Relaxed cone map for POM and per-vertex curvature for silhouette POM
- [x] R4: Normals use the MikkTSpace tangent basis
- [x] R5: Edge padding (dilation) on every map
- [x] R6: Preview the low-poly mesh with POM and silhouette POM on

## Verification (built right)
- [ ] V1: The normal map of a known test pair matches a reference bake (e.g. Blender) within tolerance
- [ ] V2: No seams visible in the preview at UV chart borders

## Validation (built the right thing)
- [ ] VA1: Owner bakes a real asset; the low-poly mesh with POM reads as the high-poly mesh

## Log
- 2026-12-15: R6: `meshmaps` Screen (`useMeshmapsView.ts`): the output low mesh with normal map, POM (relaxed cone stepping through the height, low surface = top of the shell, 6-step bisect) or silhouette POM (ray bent by `_CURVATURE`, k·s²/2, discarded once it leaves the shell), with a depth slider. Checked on a bumpy sphere pair: the 960-triangle low mesh with silhouette POM shows the same bump layout, shading and bumpy outline as the 147k-triangle high mesh rendered beside it. Open: V1 vs Blender, V2 (seams), frame cost not measured (the browser pane was throttled).
- 2026-12-15: `meshmaps` web module (`modules/lab/ui/meshmaps`): one GLB with `*_high` and `*_low` nodes. Auto cage = low texel pushed out along its smooth normal by `ray_distance`, first high hit within 2×. Three GPU passes (cage hit per texel, one thread per hemisphere ray, per-texel reduce): normal, height, AO, bent normal, curvature, thickness, ID, all padded by one shared dilation; relaxed cone map from the height (new `relaxed` cone shader, shared with `conemap`). MikkTSpace tangents via the `mikktspace` wasm when TANGENT is missing; output GLB = low mesh with normal + AO maps, TANGENT and `_CURVATURE`. Oracle: identical high/low spheres → every covered texel within 5° of flat (mean 1.4°). 512² × 64 rays on 147k triangles: 1 s GPU, 2.3 s total. Open: V1 vs Blender, V2.
- 2026-12-14: Created. Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
