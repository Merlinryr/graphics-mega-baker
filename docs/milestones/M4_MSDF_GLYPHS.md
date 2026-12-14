# M4: MSDF Glyphs

**State:** In progress (built; owner checks pending)
**Goal:** Bake font glyphs into MSDF atlases.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: none

## Requirements
- [x] R1: New module (no repo to port), built on [msdfgen](https://github.com/Chlumsky/msdfgen) / msdf-atlas-gen
- [x] R2: Input TTF/OTF and a charset; output atlas image + metrics JSON
- [x] R3: Options: glyph size, distance range, atlas size, SDF/PSDF/MSDF/MTSDF
- [x] R4: Live text preview rendered from the atlas

## Verification (built right)
- [ ] V1: Output matches msdf-atlas-gen on the same font and settings
- [x] V2: Preview renders sharp text at 4× scale

## Validation (built the right thing)
- [ ] VA1: Owner uses the atlas in a real project with no changes

## Log
- 2026-12-14: Created
- 2026-12-14: No repo to port; build on msdfgen
- 2026-12-14: Built: `modules/msdf` (module `msdf`) on `fdsm` (pure-Rust msdfgen port, no C++ build); PSDF = all-white edge coloring. Glyph boxes, half-texel bounds, `kern`-table kerning and JSON follow msdf-atlas-gen (`yOrigin: bottom`), so msdf-atlas-gen loaders read it as is. Packed with `crates/atlas` into the smallest power-of-two square ≤ `atlas_size`. Preview: raw WebGPU text renderer (`ui/msdf/useMsdfText.ts`), checked sharp at 4×. V1 test compares plane bounds with `msdf-atlas-gen` only when it is on PATH (it was not here); GPOS kerning not read
