# M18: Texture compression lab

**State:** Planned
**Goal:** Compare block, RDO and neural texture compression side by side with error heatmaps.

## Relations
- Depends on: [M3](M3_KTX2_CONVERSION.md)
- Enables: none

## Requirements
- [ ] R1: Neural texture compression: tiny MLP per material, decoded in WGSL
- [ ] R2: RDO settings for UASTC with a size/PSNR curve
- [ ] R3: Per-texel error heatmaps and a flip-book A/B view

## Verification (built right)
- [ ] V1: Decoded textures match the reference decoder bit-for-bit where a reference exists
- [ ] V2: Reported PSNR matches an independent computation

## Validation (built the right thing)
- [ ] VA1: Owner picks a codec per texture from the lab

## Log
- 2026-12-15: Created. Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
