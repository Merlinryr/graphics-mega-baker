# M17: Meshlets and cluster LOD

**State:** In progress
**Goal:** Meshlets, cluster bounds and a Nanite-style LOD DAG for WebGPU mesh shading emulation.

## Relations
- Depends on: [M7](M7_DYNAMIC_LODS.md)
- Enables: none

## Requirements
- [x] R1: meshoptimizer meshlets with cone and sphere bounds
- [x] R2: Cluster LOD DAG with error metrics
- [x] R3: Debug views: meshlet colours, LOD level, culled clusters
- [x] R4: GLB extension or sidecar bin with the cluster data

## Verification (built right)
- [x] V1: Every triangle appears in exactly one meshlet per LOD
- [x] V2: Screen-space error stays under the target at every LOD switch

## Validation (built the right thing)
- [ ] VA1: Owner renders a dense model with the clusters on the web

## Log
- 2026-12-15: `meshlets` web module (`modules/lab/ui/meshlets`). R1: meshoptimizer `buildMeshlets` (max vertices/triangles, cone weight) + `computeMeshletBounds` per cluster. R2: clusterlod-style DAG: greedy groups of `group` clusters grown through the most shared boundary edges (position ids, so UV seams join), each group compacted and simplified to half with `LockBorder` + `ErrorAbsolute`, re-split; group error = max(simplify error, children), group sphere = `computeSphereBounds` of the children's LOD spheres; groups that keep >85 % are retried next round. 147k-triangle knot: 1545 meshlets → 3626 clusters, 13 levels, halving each level (147456 → 73562 → … → 52), one root, 0.42 s. R3: Screen (`useMeshletView.ts` on `useViewport`): meshlet / LOD-level colours, pixel threshold slider picking the cut live (cut clusters/triangles, frustum- and cone-culled counts), a frozen cull camera with its frustum drawn and culled clusters in red; demo knot before a bake. R4: `meshlets.glb` (input welded, indices in level-0 meshlet order, other attributes and materials kept), `meshlets.bin` + `meshlets.json` (layout below, also in the JSON). Oracles (`cluster.test.ts`): level 0 is a permutation of the source triangles, limits held, brute-force cone test never rejects a front-facing triangle, parent error ≥ child and parent sphere ⊇ child (so projected error grows towards the roots from any eye), every cut at 0.25–32 px is closed with each edge used twice (coarsest cut: even counts, the tube pinches), bin round trip. Open: VA1 on WebGPU, no GLB extension (sidecar only), node transforms ignored (clusters in mesh space), greedy grouping instead of METIS, no headless bake test.
  - meshlets.bin, little-endian, sections 4-byte aligned, per primitive `positions` (f32 xyz), `clusters` (112 B each, level 0 first), `vertices` (u32 → primitive vertex), `triangles` (u8 ×3 → cluster vertex). Cluster: u32 vertexOffset, vertexCount, triangleOffset (byte), triangleCount; f32 center xyz, radius; coneApex xyz, coneCutoff; coneAxis xyz, u32 level; selfSphere xyzr; parentSphere xyzr; selfError, parentError (+inf at roots); 8 B pad. Cut: draw when project(self) ≤ t < project(parent), project = error / max(|c − eye| − r, 1e-6) · (heightPx/2) / tan(fovY/2).
- 2026-12-15: Created. Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
