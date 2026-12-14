# M3: KTX2 Conversion

**State:** Planned
**Goal:** Convert textures (PNG/JPG/EXR/HDR) to KTX2 with Basis Universal, and back.

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: [M5](M5_OCTAHEDRAL_IMPOSTORS.md), [M8](M8_LIGHT_BAKER.md) (compressed outputs)

## Requirements
- [ ] R1: ETC1S and UASTC encoding, with quality, mipmaps, color space and normal-map options
- [ ] R2: Batch convert a folder
- [ ] R3: Convert the textures inside a glTF in place (KHR_texture_basisu)
- [ ] R4: Side-by-side preview with size and compression ratio

## Verification (built right)
- [ ] V1: Output passes `ktx validate` (KTX-Software)
- [ ] V2: Output loads in three.js KTX2Loader

## Validation (built the right thing)
- [ ] VA1: Owner converts a real texture set; quality and size are acceptable

## Log
- 2026-12-14: Created
- 2026-12-14: Research: [baking techniques survey](../research/2026-12-14_BAKING_TECHNIQUES_SURVEY.md)
