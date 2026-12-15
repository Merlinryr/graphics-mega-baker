# KTX2 (`ktx2`)

Converts images, folders and glTF textures to KTX2 with Basis Universal. The file holds mips and a compressed payload that the GPU transcodes at load time to its native format (BC, ASTC or ETC).

Source: [modules/ktx2/src](../../modules/ktx2/src). Options: `codec` (`etc1s` small, `uastc` high quality), `quality` 0–4, `mipmaps`, `kind` (color, normal, data), `max_size`, `resize` (`keep`, `multiple_of_4`, `power_of_two`), `channel_r/g/b/a` (channel packing).

## Use cases

### 1. Shrink texture memory and bandwidth
- **How:** Bake each texture to `.ktx2` and load it in the engine as a compressed texture. Pick `etc1s` for most assets and `uastc` for normals and hero textures.
- **Point:** VRAM is the main cost of textures. Block-compressed formats use 4–8× less memory than RGBA8 and cut the bandwidth each sample costs, which matters most on mobile and web.

### 2. Keep normal maps correct
- **How:** Use `kind: normal` (or name the file `_n` / `_normal`, which `auto` detects). Let the glTF path pick the kind from the material slot.
- **Point:** Normals are not colors. A sRGB curve or a generic encoder bends the vectors and gives wrong lighting. The `normal` kind applies the normal-map tuning the encoder needs.

### 3. Keep data textures linear
- **How:** Use `kind: data` for ORM, roughness, metal, height and masks (auto-detected from names like `_orm`, `_rough`, `_height`, `_mask`).
- **Point:** Data is not color. Reading it through the sRGB curve shifts the values, so metal and roughness come out wrong.

### 4. Pack channels into one texture
- **How:** Set `channel_r/g/b/a` to take a channel from another file next to the input, e.g. `channel_r: "ao.png:r"`, or a constant (`0` or `1`). A common ORM pack: R = AO, G = roughness, B = metal.
- **Point:** One texture and one sampler per material instead of three. Fewer samplers and binds per draw, and less memory from unused channels.

### 5. Save VRAM on large sources with `max_size`
- **How:** Set `max_size` (longest side, 0 keeps the size). Use `resize: multiple_of_4` for block-compressed formats, or `power_of_two` if the engine wants it.
- **Point:** A 4K texture on a prop the camera sees at 300 px wastes most of its memory. Downscaling at bake time is free at runtime. `multiple_of_4` avoids the edge artifacts that a size not divisible by 4 causes in block compression.

### 6. Mips for 3D, none for UI
- **How:** Keep `mipmaps: true` for world textures. Turn it off for UI sprites that are drawn 1:1.
- **Point:** Mips let the GPU pick a smaller level as the surface gets farther away. That removes shimmer and speeds up sampling. For 1:1 sprites they only waste memory.

### 7. Convert a whole asset folder (incremental)
- **How:** Pass a folder as input. Each file converts in parallel into a mirrored tree. Files whose source hash hasn't changed since the last run are skipped.
- **Point:** Makes the bake a cheap step in a build or watch loop. Only changed textures are re-encoded.

### 8. Ship a glTF with compressed textures
- **How:** Pass a `.gltf` / `.glb`. The output GLB stores the textures as KTX2 under `KHR_texture_basisu`. Load it in any engine that supports the extension.
- **Point:** The scene loads with compressed textures and no per-texture work at runtime. Textures get the right kind from their material slot, so one image used as color and as normal is handled correctly.

### 9. Atlas a glTF's materials
- **How:** Use the glTF atlas path (see [atlas.md](atlas.md)).
- **Point:** Materials that share a setup become one material, which cuts draw calls and state changes.

### 10. Check the result
- **How:** Decode a `.ktx2` back to PNG to compare it with the source.
- **Point:** You see the compression artifacts before the engine does. Use `quality` and the codec to trade size against those artifacts.

## Gotchas

- `etc1s` loses detail on high-frequency textures. Use `uastc` for normals and detailed albedo.
- Downscaling lowers texel density. Set `max_size` from the on-screen size, not the source size.
