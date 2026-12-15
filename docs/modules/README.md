# Modules

Each module is one bake: input files in, baked assets plus a JSON report out. Every module has the same contract (`id`, `info`, `run`), so the UI, CLI and MCP drive them all the same way.

| Module | ID | Input | Output | Page |
|---|---|---|---|---|
| KTX2 | `ktx2` | image, folder, glTF/GLB | `.ktx2` (Basis Universal), GLB with KTX2 textures | [ktx2.md](ktx2.md) |
| Atlas | `atlas` | folder, glTF/GLB | atlas pages or array texture, `atlas.json` | [atlas.md](atlas.md) |
| MSDF | `msdf` | `.ttf` / `.otf` | distance-field atlas PNG + msdf-atlas-gen JSON | [msdf.md](msdf.md) |
| Lab (web) | `bluenoise`, `brdf`, `conemap`, `sdf`, `directional`, `lightbaker`, `lods`, `meshmaps`, `impostor`, `vat`, `cascades`, `probes`, `meshlets`, `ocean`, `stochastic`, `cloudnoise`, `flowmap` | none, an image, a GLB or a PLY | PNG, EXR, HDR or float `.bin` textures + JSON; GLBs (LODs, mesh maps, lightmapped scene, impostor, VAT mesh, meshlet order); GLSL/WGSL/TSL snippets | [lab.md](lab.md) |

## Shared building blocks

- **`crates/core`**: the `Bake` and `Module` traits, `Ctx` (progress and cancel), presets.
- **`crates/atlas`**: the shelf packer every atlas uses. Padded slots, aligned to the block size and mip grid, so compression and mips never mix two images.
- **`crates/gltf-inspect`**: reads glTF and reports textures and issues. The KTX2 and Atlas modules use it to walk a glTF's materials.
- **`crates/registry`**: the one list of Rust modules (`MODULES`) and `get(id)`.
- **`crates/cli`**: the `baker` CLI and stdio MCP server over Rust and web modules alike, with progress, logs and cancel.
- **`src/headless`**: the headless WebGPU runner that lets the CLI/MCP run web modules ([M26](../milestones/M26_HEADLESS_WEBGPU.md)).

The lab modules are web modules (`modules/lab/ui/*/bake.ts`, excluded from the Cargo workspace). They run on WebGPU in the app and follow the same `info` + `run` shape ([M14](../milestones/M14_WEB_MODULES.md)). The CLI and MCP run the same files in headless Chrome ([M26](../milestones/M26_HEADLESS_WEBGPU.md)), so agents and scripts can use them too: see [SETUP.md](../SETUP.md).

## Reading each page

Every use case gives two things:

- **How**: how to use it in a realtime renderer (what you do in the engine or shader).
- **Point**: why it matters for frame time, memory or visual quality.
