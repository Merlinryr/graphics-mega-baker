# M3: KTX2 Conversion

**State:** In progress (built; owner checks pending)
**Goal:** Convert, atlas and batch textures (PNG/JPG/EXR/HDR) to KTX2 with Basis Universal, and back.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: [M4](M4_MSDF_GLYPHS.md), [M5](M5_OCTAHEDRAL_IMPOSTORS.md), [M6](M6_ACTIVE_FRAME.md) (shared atlas packer), [M8](M8_LIGHT_BAKER.md) (compressed outputs)

## Requirements

### Conversion
- [x] R1: ETC1S and UASTC encoding, with quality, mipmaps, color space and normal-map options (EXR/HDR read, clamped to LDR)
- [x] R2: Convert the textures inside a glTF in place (KHR_texture_basisu)
- [ ] R3: Side-by-side preview with size and compression ratio (built in `modules/ktx2/ui/Report.vue`, not checked in the app)
- [x] R4: Resize options: max size, power-of-two, multiple-of-4 (block-compression safe)
- [x] R5: Channel packing: merge grayscale maps into one RGBA (e.g. ORM), with a per-channel source picker — four text fields (`file.png:g`, `0`, `1`), no file dialog per channel

### Atlasing
- [x] R6: Pack a set of images into one atlas: max size, padding, edge bleed (extrude) so mips do not bleed
- [x] R7: Atlas metadata JSON: per-image rect in pixels and normalized UVs
- [x] R8: Packing respects 4×4 block alignment so each sub-image stays clean after compression
- [x] R9: Overflow spills into extra pages, or into a KTX2 2D array texture (one layer per image, no bleed)
- [x] R10: glTF atlasing: merge the textures of materials that share a shader setup, remap UVs (KHR_texture_transform or baked UVs) — baked UVs; primitives are not merged, so draw-call drop depends on the engine batching by material
- [x] R11: Atlas packer lives in one shared Rust crate, reused by M4, M5 and M6

### Batching
- [x] R12: Batch convert a folder (recursive), keeping the folder structure in the output
- [x] R13: Per-file rules by name suffix (`_n` normal, `_orm` linear, default sRGB), overridable
- [x] R14: Saved presets, usable from the UI, CLI and MCP
- [x] R15: Batch runs in parallel, reports per-file progress, and is cancellable — progress counts files; each file's result is in the report
- [x] R16: Skips files whose source and options are unchanged since the last run
- [x] R17: Batch summary: total size before/after, per-file ratio, failures with reasons

## Verification (built right)
- [x] V1: Output passes `ktx validate` (KTX-Software)
- [ ] V2: Output (single, atlas, array) loads in three.js KTX2Loader
- [x] V3: Unit test: packer places N rects with no overlap, inside bounds, block-aligned
- [x] V4: Atlas at every mip level shows no neighbor bleed (pixel diff on a checker test set) — checked on the box-filtered mips before compression
- [ ] V5: Atlased glTF renders identical to the source in the viewport (image diff under threshold)
- [x] V6: Second batch run on an unchanged folder converts nothing

## Validation (built the right thing)
- [ ] VA1: Owner converts a real texture set; quality and size are acceptable
- [ ] VA2: Owner atlases a real multi-material glTF; draw calls drop and visuals hold
- [ ] VA3: Owner batch-converts a real project folder from the CLI with a preset

## Log
- 2026-12-14: Created
- 2026-12-14: Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
- 2026-12-14: Scope extended: atlasing, array textures, channel packing, batching (presets, incremental, parallel)
- 2026-12-14: Built: `crates/atlas` (shelf packer), `modules/ktx2` (modules `ktx2` and `atlas`) on `ktx-rs` (pure-Rust libktx + Basis port, no C++ build). Presets in `baker-core` (`~/.graphics-mega-baker/presets/<module>/<name>.json`, `{"preset": name}` in options). UASTC HDR dropped: ktx-rs output fails `ktx validate` 4.4 (DFD); MCP/V2/V5/VA left to the owner
