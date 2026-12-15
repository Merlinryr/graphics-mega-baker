# M18: Texture compression lab

**State:** In progress
**Goal:** Compare block, RDO and neural texture compression side by side with error heatmaps.

## Relations
- Depends on: [M3](M3_KTX2_CONVERSION.md)
- Enables: none

## Requirements
- [ ] R1: Neural texture compression: tiny MLP per material, decoded in WGSL (built per texture, RGB only; per material open)
- [x] R2: RDO settings for UASTC with a size/PSNR curve
- [x] R3: Per-texel error heatmaps and a flip-book A/B view

## Verification (built right)
- [ ] V1: Decoded textures match the reference decoder bit-for-bit where a reference exists (UASTC: yes; neural WGSL vs CPU: ±1)
- [x] V2: Reported PSNR matches an independent computation

## Validation (built the right thing)
- [ ] VA1: Owner picks a codec per texture from the lab

## Log
- 2026-12-15: Built. **R2** in the Rust `ktx2` module (the only UASTC encoder): `rdo` (λ, ktx-rs `uastc_rdo_quality_scalar`, 0 off) and `rdo_sweep` (UASTC images: also writes `<stem>.rdo<λ>.ktx2` for λ 0, 0.5, 1, 2, 4, sizes after zstd). Every single-image bake now reports `psnr` (RGB, level 0 vs the resized source) and, with the sweep, `curve: [{lambda, file, bytes, psnr}]`. The ktx2 Screen draws the curve (`RateCurve` molecule, shared with the lab); clicking a point shows that file in split/flip/diff. **R1/R3** in the web module `texlab` (Textures group): input a PNG, `compare` lists KTX2 files (e.g. the sweep). Neural codec: an 8-bit latent grid (1 cell per 4×4 texels, 8 channels = 4 bpp) bilinearly sampled into a 8→16→3 MLP; trained on the CPU with Adam (seeded, the last quarter fine-tunes the MLP on the quantized latent), decoded in WGSL; `neural.bin` holds latent + ranges + f32 weights. The Screen shows split, flip (500 ms) and error ×8 views against the reference, and picks the smallest codec at ≥ `min_psnr`. Checks on a 256² noisy checker through the headless CLI: λ 0 → 4 gives 58.5 → 47.7 KB at 44.41 → 35.19 dB (λ 0.5 and 1 were slightly larger than λ 0 on this noise); neural 33.8 KB at 31.21 dB, trained in 5.8 s. V1: the Rust decode of `tex.rdo0` and `tex.rdo4` and the browser's Basis transcoder give identical RGB bytes; the neural WGSL decode differs from its CPU twin by at most 1 (f32 vs f64), and a bake fails above 1. V2: the Rust PSNR and the UI's `diff()` agree to 0.01 dB on all three KTX2s, plus `psnr_matches_formula`. PSNR on float (EXR/HDR) sources compares the 8-bit texels the encoder stores (sRGB curve for colour), not raw floats: `float_source_psnr_compares_encoded_texels` fails without it. Tests: `rdo_sweep_trades_psnr_for_bytes`, `psnr_matches_formula`, `texlab/neural.test.ts` (fit, size, determinism). Open: per-material MLP (all maps of a material in one network), alpha, VA1.
- 2026-12-15: Created. Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
