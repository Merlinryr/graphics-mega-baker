# Techniques catalogue: built, published, invented

**Date:** 2026-12-15
**Status:** Open

## Description
Every bake, debug and editor idea for the mega baker, labelled **built**, **published** (with a source) or **invented** (no source: a hypothesis to verify). It extends the [baking techniques survey](2026-12-14_BAKING_TECHNIQUES_SURVEY.md) and does not repeat it. Citations are author, title, venue and year written from memory and not yet re-checked against the papers; verify before quoting.

## Problem
Which techniques make this the reference realtime visualizer and asset baker for WebGL/WebGPU, and which of them are proven versus our own bets?

## Research

### Built (2026-12-15, web modules on WebGPU)
- `sdf`: 2D distance fields by jump flooding, brute-force checked every bake. Rong & Tan, *Jump Flooding in GPU with Applications to Voronoi Diagram and Distance Transform*, I3D 2006.
- `conemap`: cone step maps, adaptive GPU slicing, cone vs linear step heatmaps. Dummer, *Cone Step Mapping: An Iterative Ray-Heightfield Intersection Algorithm*, 2006.
- `bluenoise`: void-and-cluster with spectrum view. Ulichney, *The void-and-cluster method for dither array generation*, SPIE 1993.
- `brdf`: split-sum GGX DFG + Charlie sheen, white-furnace plot. Karis, *Real Shading in Unreal Engine 4*, SIGGRAPH 2013 course; Kulla & Conty, *Revisiting Physically Based Shading at Imageworks*, SIGGRAPH 2017 course.
- `lightbaker`: GPU BVH path tracer (sun with soft shadows, sky, one bounce) → SH L1 directional lightmap + SH L2 probe grid, with a 3D editor (sun dial, lit/irradiance/L0/uv2 views, probe spheres). Two oracles per bake: GPU rays vs CPU BVH, and sky irradiance vs quadrature. SH projection and convention follow Ramamoorthi & Hanrahan, *An Efficient Representation for Irradiance Environment Maps*, SIGGRAPH 2001, in three.js `SphericalHarmonics3` order.
- Frame budget HUD (p95, refresh rate, missed vsyncs) and on-demand rendering in every preview.

### Published, not in the survey
- **Probe volumes with visibility (DDGI):** octahedral irradiance + depth moments per probe, probe relocation and classification. Majercik et al., *Dynamic Diffuse Global Illumination with Ray-Traced Irradiance Fields*, JCGT 2019. Bakes from the `lightbaker` tracer.
- **Reservoir resampling for many lights in bakes:** ReSTIR's resampled importance sampling cuts bake noise with dozens of emitters. Bitterli et al., *Spatiotemporal reservoir resampling for real-time ray tracing with dynamic direct lighting*, SIGGRAPH 2020.
- **Gaussian splat baking:** mesh or scene → 3D Gaussians, viewed in a WebGPU sorter. Kerbl et al., *3D Gaussian Splatting for Real-Time Radiance Field Rendering*, SIGGRAPH 2023.
- **Meshlets and cluster LOD:** [meshoptimizer](https://github.com/zeux/meshoptimizer) `meshopt_buildMeshlets` and simplification, as a DAG. Karis, *Nanite: A Deep Dive*, SIGGRAPH 2021 Advances.
- **Neural texture compression:** a tiny per-material MLP decoded in the shader. Vaidyanathan et al., *Random-Access Neural Compression of Material Textures*, SIGGRAPH 2023.
- **Specular anti-aliasing:** roughness from normal-map variance per mip. Toksvig, *Mipmapping Normal Maps*, JGT 2005; Olano & Baker, *LEAN Mapping*, I3D 2010; Kaplanyan et al., *Filtering Distributions of Normals for Shading Antialiasing*, HPG 2016.
- **Horizon maps** for self-shadowed normal maps. Max, *Horizon Mapping: Shadows for Bump-Mapped Surfaces*, The Visual Computer 1988.
- **Ocean spectra:** FFT displacement tiles. Tessendorf, *Simulating Ocean Water*, SIGGRAPH 2001 course.
- **Stochastic texture tiling:** by-example noise that hides repetition. Heitz & Neyret, *High-Performance By-Example Noise using a Histogram-Preserving Blending Operator*, HPG 2018.
- **Potentially visible sets:** cell-to-cell visibility for web scenes with no GPU occlusion queries. Teller & Séquin, *Visibility Preprocessing for Interactive Walkthroughs*, SIGGRAPH 1991.
- **Shells and fins** for fur and grass cards. Lengyel et al., *Real-Time Fur over Arbitrary Surfaces*, I3D 2001.
- **Animation compression:** per-track quantisation and error metrics. [ACL](https://github.com/nfrechette/acl).
- **Surface-cache GI (research only for the web):** Wright et al., *Lumen: Real-time Global Illumination in Unreal Engine 5*, SIGGRAPH 2022 Advances.

### Invented here (no source; each needs its oracle before it ships)
- **Bake diff:** two bakes of the same scene → a per-texel ΔE heatmap and a "what changed" list (sun moved, probes moved). Hypothesis: catches lighting regressions in CI like image tests.
- **Leak detector:** lightmap texels whose hemisphere rays mostly hit backfaces sit inside geometry. Paint them red and auto-nudge their origin. Hypothesis: fixes most dark seams before denoising.
- **Probe gravity:** move probes stuck inside geometry along the mean backface-ray direction until they reach free space. Close to DDGI relocation, but done once at bake time.
- **Seam-aware SH stitching:** solve per-seam-edge least squares so both sides of a UV seam evaluate the same SH. Extends the stitching idea in the UberBake paper (see survey) to SH bands.
- **Texel budget planner:** given a target VRAM and a camera path, assign lightmap texel density per mesh by screen coverage. Hypothesis: better than uniform density at the same memory.
- **Shader cost oracle:** compile each preview material to WGSL, count ops and texture taps per pixel, and show a heatmap next to the frame HUD.
- **Frame doctor:** record the last N frames' passes and timings (timestamp queries when the adapter allows them) into a timeline you can scrub.
- **PBR validator:** flags albedo outside measured ranges, non-binary metalness and roughness/normal mismatches, on the texture and in the viewport.
- **Cone-traced lightmap AO from the cone map:** reuse `conemap` cones as a free horizon/AO term for relief surfaces at runtime.
- **Blue-noise baked sampling:** use the `bluenoise` tile as the per-texel rotation in the light tracer, so low sample counts look like grain instead of blotches.

## Conclusion
- The tracer, oracles and editor built for `lightbaker` are the shared base for DDGI probes, leak detection, AO and splat baking. The next modules should reuse them rather than add renderers.
- New work is recorded as milestones M15–M26 (see [ROADMAP](../ROADMAP.md)). Invented items live in [M24](../milestones/M24_INVENTIONS_LAB.md) until their oracle passes.
