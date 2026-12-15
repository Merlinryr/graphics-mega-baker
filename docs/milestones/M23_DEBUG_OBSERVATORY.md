# M23: Debug observatory

**State:** Planned
**Goal:** Debug views that explain where frame time and quality go.

## Relations
- Depends on: [M14](M14_WEB_MODULES.md)
- Enables: none

## Requirements
- [ ] R1: Frame doctor: scrubbable timeline of passes with timestamp queries when available
- [ ] R2: Shader cost oracle: ops and taps per pixel as a heatmap
- [ ] R3: Texel density and mip-level auditor in the viewport
- [ ] R4: PBR validator for albedo, metalness and roughness ranges
- [ ] R5: Overdraw view

## Verification (built right)
- [ ] V1: Timeline durations match the frame HUD within 10%

## Validation (built the right thing)
- [ ] VA1: Owner finds a real perf or quality bug with it

## Log
- 2026-12-15: Created. Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
