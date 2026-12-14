# M4: MSDF Glyphs

**State:** Planned
**Goal:** Bake font glyphs into MSDF atlases.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: none

## Requirements
- [ ] R1: New module (no repo to port), built on [msdfgen](https://github.com/Chlumsky/msdfgen) / msdf-atlas-gen
- [ ] R2: Input TTF/OTF and a charset; output atlas image + metrics JSON
- [ ] R3: Options: glyph size, distance range, atlas size, SDF/PSDF/MSDF/MTSDF
- [ ] R4: Live text preview rendered from the atlas

## Verification (built right)
- [ ] V1: Output matches msdf-atlas-gen on the same font and settings
- [ ] V2: Preview renders sharp text at 4× scale

## Validation (built the right thing)
- [ ] VA1: Owner uses the atlas in a real project with no changes

## Log
- 2026-12-14: Created
- 2026-12-14: No repo to port; build on msdfgen
