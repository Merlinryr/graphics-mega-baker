# M20: Procedural bakes

**State:** In progress
**Goal:** Bake the procedural textures web shaders cannot afford: ocean spectra, stochastic tiling, 3D cloud noise, flow maps.

## Relations
- Depends on: [M12](M12_LUTS_NOISE.md)
- Enables: none

## Requirements
- [x] R1: Tessendorf FFT ocean displacement and normal tiles
- [x] R2: Histogram-preserving stochastic tiling (Heitz & Neyret) inputs
- [x] R3: Tileable Perlin-Worley 3D noise
- [x] R4: Curl-noise flow maps

## Verification (built right)
- [ ] V1: Every tile wraps with no seam (edge difference below 1/255)
- [ ] V2: Ocean spectrum energy matches the chosen spectrum within 5%

## Validation (built the right thing)
- [ ] VA1: Owner uses a baked tile in a shipped shader

## Log
- 2026-12-15: First runs on WebGPU, through the CLI ([M26](M26_HEADLESS_WEBGPU.md) headless runner, nvidia lovelace), default options. ocean 256²: 112 ms GPU, Hs 5.92 m, energy 0.830× Phillips (one seed, so V2 per seed is still open), seam 1.14. cloudnoise: shape 128³ in 5.9 s GPU cold, 0.4 s with Chrome's shader cache warm (seam 1.03), detail 32³ in 31 ms (seam 1.14). flowmap 512²: seam 0.87, 8-bit divergence 0.32%. Output files (not reports, which hold timings) match the browser pane byte for byte.
- 2026-12-15: Four web modules in `modules/lab/ui/`, each with a Screen and tests. Shared helper: `seam.ts` (wrap-step ÷ inner-step ratio, ≈ 1 when a texture tiles), used by three of them as V1 evidence and logged with every bake. **ocean** (R1): Tessendorf with the Phillips spectrum (A = 0.0081 times Δk², so heights do not depend on the grid; Nyquist row and column zeroed so the spectrum stays Hermitian). h0, h(k,t) and dispersion ω = √(gk), quantised to 2π/T for loops. 4 packed complex fields (height, slopes, choppy D, ∂D) run through a radix-2 Stockham inverse FFT in WGSL, then normal = ∂P/∂z × ∂P/∂x and the Jacobian. Output is raw RGBA32F bins (exact signed floats, frame-major, the web uploads them as a `DataArrayTexture`) plus a normal PNG. Screen: a 3×3 tiled three.js surface, shaded / normals / wireframe. Oracles: CPU Stockham matches the naive DFT (< 1e-9); h(k,t) is Hermitian, so the height is real (imag < 1e-9 × max); packed fields unpack to h and ∂h/∂x; Phillips energy within 5% (mean of 24 seeds, Parseval: per-seed scatter is 4.5% on a 500 m patch and 31% on a 60 m patch); the loop wraps at T. **stochastic** (R2): Heitz & Neyret: T Gaussianised per channel (ties share their mean rank), an inverse-histogram LUT, optional PCA colour space. Outputs are PNG T, a W×1 LUT and the basis in the report. Screen: naive vs stochastic tiling side by side (CPU, the same `tile()` the tests check); with no input it runs on a demo exemplar. Oracle: KS histogram distance < 0.05 vs the input (0.03 RGB, 0.04 PCA), LUT(T) restores the input, and it beats linear blending. **cloudnoise** (R3): Schneider's Perlin-Worley in R, Worley fBm ×1/×2/×4 in GBA (128³), Worley fBm in RGB (32³). WGSL, lattices wrapped per octave. Output is straight-alpha RGBA8 slice-atlas PNGs (16×8 slices of 128², through octim's PNG writer: a canvas would premultiply the A data). The bake fails if a channel is flat and logs the seam ratio. Screen: 2×2 slice viewer and a raymarched cloud box (shape only, Beer + dual HG). **flowmap** (R4): Bridson curl of tileable Perlin fBm by central differences, so the discrete divergence is 0 in float (< 1e-5 of the speed; the 8-bit PNG's divergence is logged). Outputs are an RG PNG and an RG32F bin. Screen: Vlachos two-phase flow on a test pattern. 14 tests pass. Open: nothing run on WebGPU yet (FFT, noise and Screens are untested on the GPU), V1 on real outputs, V2 per seed, VA1.
- 2026-12-15: Created. Research: [techniques catalogue](../research/2026-12-15_TECHNIQUES_CATALOGUE.md)
