# Baking techniques survey

**Date:** 2026-12-14
**Status:** Open

## Description
A survey of proven and recent rendering techniques whose data can be baked offline. Each one is a candidate module or a feature of an existing module.

## Problem
Which techniques should the mega baker offer, and what makes each one simple to bake for both people and agents?

## Research

### Global illumination and lightmaps (→ M8)
- Lightmapper basics: path tracing on the GPU, then denoising, dilation and seam stitching. Seyb et al., [The design and evolution of the UberBake light baking system](https://cs.dartmouth.edu/wjarosz/publications/seyb20uberbake.pdf), SIGGRAPH 2020.
- Directional lightmaps (SH or SG) keep normal-map detail and a specular term. Pettineo, [SG Series and The Baking Lab](https://therealmjp.github.io/posts/new-blog-series-lightmap-baking-and-spherical-gaussians), 2016.
- Production pipeline (lightmaps, probes, time-of-day): [Precomputed GI in Frostbite](https://media.contentapi.ea.com/content/dam/eacom/frostbite/files/gdc2018-precomputedgiobalilluminationinfrostbite.pdf), GDC 2018.
- Lightmap UV charts: [xatlas](https://github.com/jpcy/xatlas). Denoising: [Intel Open Image Denoise](https://github.com/RenderKit/oidn).
- Newer, compressed baked GI:
  - [Gaussian Compression for Precomputed Indirect Illumination](https://magicdawn.tencent.com/academic/pages/gpc.html), SIGGRAPH 2025.
  - Cao, [Decoding Light: neural irradiance volume for time of day](https://media.gdcvault.com/gdc2025/Slides/Cao_Luyan_DecodingLightNeural.pdf), GDC 2025.
- Current AAA reference: Sousa, [idTech 8 Global Illumination](https://www.advances.realtimerendering.com/s2025/content/SOUSA_SIGGRAPH_2025_Final.pdf), SIGGRAPH 2025 Advances.

### Light probes and spherical harmonics (→ M8)
- L2 SH irradiance from an environment map uses 9 coefficients. Ramamoorthi & Hanrahan, *An Efficient Representation for Irradiance Environment Maps*, SIGGRAPH 2001.
- Precomputed radiance transfer for self-shadowed SH lighting. Sloan, Kautz & Snyder, *Precomputed Radiance Transfer*, SIGGRAPH 2002.
- Probe grids with visibility, which stops light leaks:
  - McGuire et al., [Light Field Probes](https://research.nvidia.com/node/2849), I3D 2017.
  - Majercik et al., [DDGI](https://jcgt.org/published/0008/02/01/), JCGT 2019. DDGI stores octahedral irradiance plus depth moments.
- Probe placement and leak tools, as used in production:
  - Patry, [Ghost of Tsushima lighting](https://www.advances.realtimerendering.com/s2021/jpatry_advances2021.pdf), SIGGRAPH 2021.
  - [Ambient Diffuse Lighting in Ghost of Yōtei](https://schedule.gdconf.com/session/ambient-diffuse-lighting-in-ghost-of-ytei/915340), GDC.
- Hemisphere-based probes: Roughton, [Hemispheres](https://advances.realtimerendering.com/s2024/content/Roughton/SIGGRAPH%20Advances%202024%20-%20Hemispheres%20Presentation%20Notes.pdf), SIGGRAPH 2024 Advances.
- Reflection probes:
  - Prefiltered GGX cubemaps and a BRDF LUT. Karis, *Real Shading in Unreal Engine 4*, SIGGRAPH 2013.
  - Box-projected parallax correction. Lagarde, *Local Image-based Lighting with Parallax-corrected Cubemaps*, SIGGRAPH 2012.

### Radiance cascades (→ new 2D GI module; 3D is research)
- Radiance cascades use probes that trade angular resolution against spatial resolution at each cascade. The cost does not depend on scene complexity.
  - Sannikov, *Radiance Cascades*, 2023 preprint. Overview: [80.lv](https://80.lv/articles/radiance-cascades-new-approach-to-calculating-global-illumination).
  - Osborne & Sannikov, [arXiv 2408.14425](https://arxiv.org/abs/2408.14425), 2024.
- 2D version: Freeman, Sannikov & Margel, [Holographic Radiance Cascades for 2D GI](https://arxiv.org/abs/2505.02041v1), 2025.
- 3D world space: Freeman & Sannikov, [Split Radiance Cascades](https://arxiv.org/pdf/2607.20384), arXiv. Its date and venue are not verified.
- What we can bake: 2D lightmaps for sprite and UI scenes. The runtime needs an SDF of the scene, which the SDF module bakes.

### Dynamic geometry (→ M7 and new modules)
- Cluster LOD as a DAG, Nanite-style:
  - Karis, *Nanite*, SIGGRAPH 2021 Advances.
  - meshoptimizer [clusterlod.h](https://raw.githubusercontent.com/zeux/meshoptimizer/master/demo/clusterlod.h).
  - Kapoulkine, [Billions of triangles in minutes](https://zeux.io/2025/09/30/billions-of-triangles-in-minutes/), 2025.
- Vertex animation textures (VAT): bake per-vertex or per-bone animation into textures, which lets one instanced draw call render a whole crowd.
  - [GPU Gems 3, ch. 2](https://developer.nvidia.com/gpugems/GPUGems3/gpugems3_ch02.html).
  - SideFX, [VAT for crowds](https://www.sidefx.com/learn/talks/vertex-animation-textures-for-crowds/).
  - Bone baking cuts the file size by about 20×: [Zugalu / Thrive](https://unity.com/resources/zugalu-entertainment-thrive-heavy-lies-the-crown).
- Pivot painting: per-vertex pivots and hierarchy stored in UVs or textures, used for procedural wind on foliage. Epic, *Pivot Painter 2*, UE docs.
- Flipbooks with motion vectors: render a simulation into an atlas plus a motion-vector atlas so frames blend smoothly. This is the same capture rig as the impostor module (M5).
- Octahedral impostors: Brucks, *Octahedral Impostors*, Epic, 2018.

### Surface detail: POM and silhouettes (→ new surface-detail module)
- Parallax occlusion mapping: Tatarchuk, [POM](https://faculty.digipen.edu/~gherron/references/References/SurfaceDetail/Tatarchuk-POM-SI3D06.pdf), I3D 2006.
- Relaxed cone stepping needs fewer steps and baked cone maps. Policarpo & Oliveira, *Relaxed Cone Stepping for Relief Mapping*, GPU Gems 3 ch. 18, 2007.
- Silhouettes: [CryEngine Silhouette POM](https://www.cryengine.com/docs/static/engines/cryengine-3/categories/1114113/pages/1048726) and Jeschke et al., [Interactive Smooth and Curved Shell Mapping](https://www.cg.tuwien.ac.at/research/publications/2007/JESCHKE-2007-ISC/JESCHKE-2007-ISC-Preprint.pdf), EGSR 2007.
  - Per-vertex curvature also gives silhouettes. Oliveira & Policarpo, *An Efficient Representation for Surface Details*, 2005.
- Tessellation-free displacement:
  - Thonat et al., [Tessellation-free displacement mapping](https://history.siggraph.org/?p=214200), SIGGRAPH Asia 2021.
  - [Projective Displacement Mapping](https://arxiv.org/html/2502.02011v1), 2025.
- What we can bake:
  - From a high-poly to a low-poly mesh with a cage: height, normal, bent normal, AO, curvature, thickness and cone maps.
  - Per-vertex curvature, for silhouette POM.

### Distance fields (→ new SDF module, from shader-craft)
- Jump flooding builds 2D and 3D SDFs in log₂(N) passes. Rong & Tan, *Jump Flooding in GPU*, I3D 2006.
- Mesh SDF volumes serve soft shadows, AO and collision. They are the input to radiance cascades and SDF ray marching.
- MSDF for glyphs and icons: Chlumský, [msdfgen](https://github.com/Chlumsky/msdfgen), 2015 thesis (→ M4).

### Ambient occlusion (→ M8)
- Ground-truth AO with bent normals and cone-traced specular occlusion. Jimenez et al., *Practical Real-Time Strategies for Accurate Indirect Occlusion*, SIGGRAPH 2016 course.
- What we can bake: AO, bent normals and thickness, as textures or per vertex.

### Lookup tables and procedural textures (→ new LUT module, from shader-craft)
- BRDF integration LUT. Karis 2013. Multi-scatter variant: Fdez-Agüera, *A Multiple-Scattering Microfacet Model for Real-Time IBL*, JCGT 2019.
- Linearly transformed cosines (LTC) for area lights. Heitz et al., *Real-Time Polygonal-Light Shading with LTC*, SIGGRAPH 2016.
- Sky and atmosphere LUTs: Hillaire, *A Scalable and Production Ready Sky and Atmosphere Rendering Technique*, EGSR 2020.
- Spatiotemporal blue noise. Wolfe et al., *Spatiotemporal Blue Noise Masks*, EGSR 2022.
- Tileable 3D noise for clouds (Perlin-Worley). Schneider, *The Real-Time Volumetric Cloudscapes of Horizon Zero Dawn*, SIGGRAPH 2015.
- Tonemap and color-grading 3D LUTs: see `.claude/skills/shader-craft/references/color-post.md`.

### Texture compression (→ M3)
- Basis Universal (ETC1S and UASTC) remains the safe choice for KTX2.
- Neural texture compression is promising but not portable yet:
  - Vaidyanathan et al., [Random-Access Neural Compression of Material Textures](https://arxiv.org/pdf/2305.17105), SIGGRAPH 2023.
  - Fujieda & Harada, [Neural Texture Block Compression](https://arxiv.org/pdf/2407.09543), 2024. It outputs standard BC formats.

### Agent-friendly baking (→ M1)
- Every bake is a pure function of (input, options). The options form a JSON Schema, and the output is a set of files plus a JSON report.
- Bakes then work the same way from the UI, a headless CLI, and an MCP tool. Agents read the schema, run the bake, and check the report.
- Determinism (fixed seeds) makes outputs diffable and testable against a reference.

## Conclusion
- The core set is proven and simple: lightmaps, AO and bent normals, SH/DDGI probes, reflection probes, impostors, cluster LOD, VAT, SDF and LUTs. Radiance cascades, neural compression and Gaussian-compressed probes stay experimental until a portable runtime exists.
- Proposed modules beyond M2–M8:
  - Mesh maps (high → low poly), including the POM and silhouette inputs
  - SDF / JFA
  - VAT and pivot painting
  - LUT and noise
  - 2D radiance cascades
  - Reflection probes, folded into M8
- M1 should make every module a schema-driven pure function, exposed through the UI, the CLI and MCP.
- Next step: confirm the module list, then add milestones and link them here. Related records: [M1](../milestones/M1_CORE_SHELL.md), [M7](../milestones/M7_DYNAMIC_LODS.md), [M8](../milestones/M8_LIGHT_BAKER.md).
