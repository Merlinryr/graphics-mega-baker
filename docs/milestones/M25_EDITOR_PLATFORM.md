# M25: 3D editor platform

**State:** Planned
**Goal:** One shared 3D editor for every bake that needs one.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md), [M14](M14_WEB_MODULES.md)
- Enables: [M15](M15_PROBE_VOLUMES.md), [M16](M16_GAUSSIAN_SPLATS.md), [M21](M21_VISIBILITY_BAKES.md)

## Requirements
- [ ] R1: Selection, TransformControls gizmos and bounds boxes bound to flat numeric options
- [ ] R2: Undo/redo on the options, so presets and Live keep one source of truth
- [ ] R3: Camera bookmarks and split views (lit / debug)
- [ ] R4: One renderer shared by kept-alive tabs

## Verification (built right)
- [ ] V1: Every gizmo edit round-trips through options and presets

## Validation (built the right thing)
- [ ] VA1: Owner sets up a bake without touching the form

## Log
- 2026-12-15: Created. Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
