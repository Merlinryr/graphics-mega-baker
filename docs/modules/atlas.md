# Atlas (`atlas`)

Packs a folder of images into KTX2 atlas pages, or into one KTX2 array texture, and writes `atlas.json` with each image's rect. It can also atlas a glTF's materials into one shared texture per slot.

Source: [modules/ktx2/src/atlas.rs](../../modules/ktx2/src/atlas.rs) and [gltf_atlas.rs](../../modules/ktx2/src/gltf_atlas.rs). Packing uses [crates/atlas](../../crates/atlas/src/lib.rs). Options: `layout` (`pages` or `array`), `max_size`, `padding`, `extrude`, `mip_levels`, `codec`, `quality`, `kind`.

## Use cases

### 1. Cut draw calls for many small textures (pages)
- **How:** Pass a folder of sprites, icons or decals. Use `layout: pages`. Read `atlas.json` and store each image's UV rect in your engine. Overflow spills into more pages.
- **Point:** Every texture switch is a state change. Putting many images on one page lets many draws share a bind, so you batch them into fewer draw calls.

### 2. Use a texture array for per-instance variety (array)
- **How:** Use `layout: array`. Every image becomes one layer, all resized to the largest. Pass the layer index per instance (in a vertex attribute or a buffer).
- **Point:** Keeps each image's own texture space with no UV math and no bleeding. Good for terrain layers, tile sets or a set of materials picked per instance, all in one bind.

### 3. Prevent texture bleeding between neighbors
- **How:** Set `padding` (pixels around each image) and turn on `extrude` to fill the padding with the image's edge pixels.
- **Point:** Linear filtering and mips read a few texels past an image's edge. Without padding they pick up the neighbor's color, which shows as seams and lines at tile borders.

### 4. Keep mips clean in an atlas
- **How:** Set `mip_levels`. The packer aligns each slot to `4·2^(levels-1)`.
- **Point:** A mip level averages a 2ⁿ square. If a slot is not aligned, a coarse mip mixes two images. Alignment keeps every mip level from one image only, so far-away sprites don't turn into the wrong colour.

### 5. Compress the atlas as one texture
- **How:** Set `codec` and `quality`, as with the KTX2 module. Set `kind` (or let `auto` pick from the first image name).
- **Point:** One compressed texture instead of many. Fewer files to load and fewer resources to hold.

### 6. Merge a glTF's materials
- **How:** Pass a `.gltf` / `.glb`. Materials with the same setup share one atlas per texture slot. UVs are rewritten into the atlas, so primitives can use a single material.
- **Point:** Scenes with many similar materials (props, foliage, kit parts) collapse to a few materials. That means fewer draw calls and fewer state changes per frame. The cost is texel density, which `max_size` controls.

### 7. Control atlas size against cost
- **How:** Set `max_size` (page side). Smaller pages mean more pages; larger pages mean fewer binds but more VRAM per page.
- **Point:** The page side sets the trade-off between bind count and memory. Pick the size your target GPU handles best.

## Gotchas

- Arrays need every layer the same size, so the largest image sets the cost for all layers.
- Changing `padding` or `mip_levels` changes every UV in the atlas. Re-read `atlas.json` after each bake.
- Primitives whose UVs leave 0–1 (tiling) are not merged. They are skipped and listed in the report with the reason, so they keep their own material.
