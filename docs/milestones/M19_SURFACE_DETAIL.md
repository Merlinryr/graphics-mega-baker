# M19: Surface detail maps

**State:** Planned
**Goal:** The maps that make flat surfaces look deep and stable: relaxed cones, horizon maps, bent normals, specular AA.

## Relations
- Depends on: [M9](M9_MESH_MAPS.md), [M14](M14_WEB_MODULES.md)
- Enables: none

## Requirements
- [ ] R1: Relaxed cone maps (Policarpo & Oliveira)
- [ ] R2: Horizon maps for self-shadowed normal maps
- [ ] R3: Toksvig / LEAN roughness per mip from normal maps
- [ ] R4: Silhouette POM preview in the editor

## Verification (built right)
- [ ] V1: Relaxed cones never step past the first hit on the test heightfields
- [ ] V2: Toksvig roughness removes specular shimmer in the zoom-out test

## Validation (built the right thing)
- [ ] VA1: Owner uses the maps in a real material

## Log
- 2026-12-15: Created. Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
