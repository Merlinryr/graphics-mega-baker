# Lab modules

The lab has seventeen small tools. Each one makes a picture or table that a game or 3D app uses while drawing. They run in the browser, so you don't install anything. You set a few options, press bake, and get a file to load into your engine.

Source: [modules/lab/ui](../../modules/lab/ui). These are web modules ([M14](../milestones/M14_WEB_MODULES.md)). Scripts and AI agents can run every one of them too, from the `baker` command line or its MCP server, on the same GPU code ([SETUP.md](../SETUP.md), [M26](../milestones/M26_HEADLESS_WEBGPU.md)). Output files match the app's byte for byte.

| Module | What it makes | Good for |
|---|---|---|
| [Blue noise](#blue-noise-bluenoise) | A tile of random-looking dots | Smooth fades and gradients without visible patterns |
| [BRDF LUT](#brdf-lut-brdf) | A lookup chart for shiny surfaces | Realistic reflections and fabric shine |
| [Cone map](#cone-map-conemap) | A map that helps draw bumps and depth | Fake 3D bumps on flat walls and floors |
| [2D SDF](#2d-sdf-sdf) | A shape that stays sharp at any size | Icons, outlines, and soft edges |
| [Directional baker](#directional-baker-directional) | How open or thick a mesh is in every direction, per vertex | Soft shadows and see-through glow that follow a moving light |
| [Light baker](#light-baker-lightbaker) | Sun and sky light baked into a lightmap and a probe grid | Soft shadows and bounce light for free at runtime |
| [LODs](#lods-lods) | Lighter copies of a mesh, each with half the triangles | Far-away objects that cost less to draw |
| [Mesh maps](#mesh-maps-meshmaps) | Textures that carry a detailed mesh's surface onto a simple one | A cheap mesh that looks like the detailed one |
| [Impostors](#impostors-impostor) | Pictures of a mesh from many angles, packed in one `.glb` | Far trees and props drawn as one flat card |
| [Vertex animation textures](#vertex-animation-textures-vat) | An animation stored in a texture | Crowds of animated objects in one draw call |
| [2D radiance cascades](#2d-radiance-cascades-cascades) | Light bouncing around a 2D scene, as an HDR image | Glowing lights and soft shadows in 2D games and UI |
| [Probe volume](#probe-volume-probes) | A 3D grid of light probes that don't leak through walls | Bounce light on moving objects and dynamic scenes |
| [Meshlets](#meshlets-meshlets) | A mesh cut into small clusters with a LOD tree | Drawing huge meshes at the detail each pixel needs |
| [FFT ocean](#fft-ocean-ocean) | Seamless ocean wave tiles, still or looping | Open water without simulating waves every frame |
| [Stochastic tiling](#stochastic-tiling-stochastic) | Two small images that let a texture repeat without visible tiles | Ground, rock and grass that cover big areas |
| [Cloud noise](#cloud-noise-cloudnoise) | Tileable 3D noise volumes for clouds | Raymarched skies and fog |
| [Flow map](#flow-map-flowmap) | Swirling directions that never pile up | Moving water, lava, smoke on flat surfaces |

Two terms used below:
- **Texture**: an image that a 3D object is covered with.
- **Lookup table (LUT)**: a small chart the game reads from, like a cheat sheet, instead of working out the answer every frame.

---

## Blue noise (`bluenoise`)

**In one line:** a tile of dots scattered so they look like fine grain, not stripes or clumps.

**Think of it as:** sprinkling salt evenly over a plate. Random sprinkles clump together, but the blue noise pattern is spread out so no spot looks busier than another.

**Use it when:**
- A smooth colour change (a sky, a fog, a dark room) shows bands instead of a smooth fade.
- You want something to look see-through without sorting the objects.

**How it helps:**
- It hides the bands. Adding a little of this grain to a gradient breaks up the stripes your eye would otherwise see.
- It makes see-through objects like leaves or fading walls. The game skips some pixels based on this pattern, so the object looks half-transparent with no extra drawing work.
- It makes noise look nicer. Noise from a shadow or a light is spread out evenly, so the game's cleanup pass can remove it more easily.

**How to use it:**
1. Bake a tile (`size` 64 is the usual choice).
2. Load it as a texture that repeats.
3. Compare each pixel's value in the tile with the amount you want to show, and keep or skip the pixel.

**Settings in plain words:**
- `size`: how big the tile is. 64 is fine for most uses.
- `seed`: a number that picks one specific pattern. The same seed always gives the same tile.
- `frames`: how many slightly shifted copies to make. Showing them one after another across frames gives a smoother result.

---

## BRDF LUT (`brdf`)

**In one line:** a chart that tells the game how shiny a surface looks, from every angle, at every roughness.

**Think of it as:** a reference card. Instead of calculating how light bounces off a rough metal every frame (slow), the game looks it up on this card (fast).

**Use it when:**
- You want reflections on shiny or matte surfaces that look right.
- You are making cloth, velvet or fur, which need a soft edge glow.

**How it helps:**
- Realistic reflections without the heavy maths. The game reads one spot on the card per pixel.
- The fabric glow (called sheen) comes from the same chart. You don't need a separate system for it.

**How to use it:**
1. Bake the chart. `size` 128 is exact; 32 is smaller and still fine with smooth filtering.
2. Load the `.bin` file as a float texture. The PNG is only for looking at it, because it loses some detail.
3. In your material shader, read the chart using the viewing angle (across the bottom) and the roughness (up the side). Use the two values it gives back to scale the reflection.

**Settings in plain words:**
- `size`: how fine the chart is.
- `samples`: how many test points the bake uses. More is more accurate and slower. Past about 1024 you won't see a difference in the PNG.

---

## Cone map (`conemap`)

**In one line:** a map that tells the game how far it can safely jump when looking for a bump on a flat surface.

**Think of it as:** a bumpy floor seen from above. For each spot, the cone map says how big a circle you can walk without hitting a raised bump. Big circles mean big safe steps.

**Use it when:**
- A brick wall, stone floor or rock needs real-looking depth, but you don't want to model it.
- You want the bumps to look right when the camera moves around, not just a flat fake.

**How it helps:**
- Bumps look 3D. Edges and dents shift as the camera moves, which a flat texture cannot do.
- It is fast. The game takes big, safe steps across the height map and stops early, so it needs few checks per pixel.
- It never walks through a bump. The step size is always safe, so the surface isn't missed.

**How to use it:**
1. Start with a grey height image (white is high, black is low).
2. Bake with `size` 256. Bigger sizes take much longer.
3. In your shader, step along the view direction, jumping by the amount the cone map gives you, until you hit a bump.

**Settings in plain words:**
- `size`: how detailed the map is. 256 is a good start. 512 can take about a minute.
- `invert`: turn this on if your image is a depth map (white is far away) instead of a height map (white is high).
- `tile`: turn this on for textures that repeat, so the edges match up.
- `relaxed`: wider cones, so even fewer steps. The march can land just inside a bump once, so the shader finishes with a short binary search.

---

## 2D SDF (`sdf`)

**In one line:** a flat shape turned into a map that knows how far every point is from its edge, so the shape stays sharp at any size.

**Think of it as:** a shape with a distance sign on every point. Points inside are marked as inside, points outside show how far away the edge is. You can then draw the edge at any thickness you like.

**Use it when:**
- You need an icon or a sprite that looks sharp when zoomed in or drawn small.
- You want an outline, a glow or a soft drop shadow around a shape.

**How it helps:**
- Crisp edges at any size. A small picture stretches to a big one without going blurry or jagged.
- Extra effects are cheap. Outline, glow and shadow are each a tiny change in the shader, not extra images.
- It works for 2D shadows and checks like "is this point inside the shape?" with one lookup.

**How to use it:**
1. Pick the source: `alpha` for a cut-out picture (a shape with a see-through background), `luma` for black art on white.
2. Bake the map.
3. In the shader, read the value and draw the edge at 50% (the middle of the scale). Move that edge to make the shape bolder or thinner, or add a second band to make an outline.

**Settings in plain words:**
- `source`: where the shape comes from, see above.
- `threshold`: how dark or see-through a pixel must be to count as part of the shape.
- `spread`: how far the soft edge reaches, in pixels. Small is sharp; big is glowy.
- `max_size`: shrink very large images before baking. The bake is faster and the result still looks sharp at normal sizes.

---

## Directional baker (`directional`)

**In one line:** for every vertex (or every texel of the UV layout), how much of the sky it can see, or how thick the mesh is, in each direction, packed into a few numbers.

**Think of it as:** standing on the statue's shoulder and looking all around. Some directions are open sky, some are blocked by the arm. The bake writes that down, then shrinks it to 4, 6 or 9 numbers.

**Use it when:**
- A light moves around a static mesh and you want soft self-shadowing without a shadow map.
- You want light to glow through thin parts (ears, cloth, leaves): use `thickness`.

**How it helps:**
- One lookup replaces many shadow rays each frame.
- Two encodings, side by side. **Axis 6** (6 numbers, an ambient cube) is cheap and soft. **SH L2** (9 numbers) keeps sharper shapes. **SH L1** is its first 4 numbers. Each one's error against the real rays is shown (mean, RMSE, max).

**How to use it:**
1. Drop a `.glb`, `.gltf` or `.ply`, or click the empty viewport to browse. The Geometry panel lists counts, bounds, which attributes exist, open edges and flipped faces. Missing normals are generated.
2. Live is on for this module: every option change re-bakes. The view refines in place at 64, 256, then the full ray count, and the camera stays put.
3. Pick what each side of the wipe shows: `source` (same light, nothing baked: the before) or an encoding. Drag the line; each side is labelled. `diff` shows |A − B| × 4. Drag the sun, or switch to `normal` to read toward the surface like ambient occlusion.
4. With `texture` output, the baked maps show on the right of the viewport; click one to enlarge it.
5. Use the files:
   - `vertex`: `directional.glb` (attributes `_VIS_SH0`, `_VIS_SH1`, `_VIS_SH2`, `_VIS_AXP`, `_VIS_AXN`) and `directional.ply` (world space, `vis_*` properties).
   - `texture`: `directional.tex.f32.bin` (4 RGBA float planes) and Axis 6 PNGs.
   - Always: `directional.glsl` or `directional.wgsl` (the `shader` option) with the read functions, and `directional.json` with the frame, layout, settings and errors.

**Settings in plain words:**
- `output`: `vertex` or `texture`. Textures need non-overlapping UVs (TEXCOORD_1, else TEXCOORD_0).
- `resolution`: texture size.
- `quantity`: `visibility` (open or blocked) or `thickness` (how far to the next surface, from just inside).
- `space`: `object` (mesh-local) or `tangent` (follows normal maps and skinning; needs TANGENT).
- `rays`: rays per sample. 512 is quick; 1152 is the high setting.
- `cone`: how wide each of the 6 Axis 6 directions looks, in degrees.
- `max_distance`: blockers farther than this count as open. 0 uses the scene size.
- `distance_weighted`: near blockers darken more than far ones.
- `shader`: `glsl` or `wgsl` for the exported read functions.

---

## Light baker (`lightbaker`)

**In one line:** the light of a sun and sky, traced on the GPU and stored in a lightmap and a grid of probes.

**Think of it as:** taking a long-exposure photo of a scene's lighting once, then painting it onto the surfaces.

**Use it when:** a scene's lighting doesn't move and you want soft shadows and bounce light without paying for them every frame.

**How to use it:**
1. Drop a `.glb`. The view is a 3D editor: drag the sun, then bake.
2. Use the files:
   - `lightbaker.glb`: the scene with lightmap UVs (TEXCOORD_1).
   - `lightmap.sh.f32.bin`: the lightmap as SH L1 (light per direction, so normal maps still react); `lightmap.png` is a preview.
   - `probes.sh.f32.bin` + `probes.json`: an SH L2 probe grid for moving objects.
   - `lightbaker.lit.glb`: a copy with the light baked into the base colour, viewable anywhere.

**Settings in plain words:**
- `lightmap`, `resolution`, `uv`: bake a lightmap, its size, and which UVs it uses (`auto` reuses existing ones when they don't overlap).
- `probes`, `probes_x/y/z`: bake a probe grid and its size.
- `samples`: rays per texel and probe; more is smoother and slower.
- `sun_*`, `sky_intensity`, `ground`: the light. `sun_angle` widens soft shadow edges.
- `albedo`, `bounce`: how much light surfaces bounce, and whether to bounce at all.
- `lit_exposure`: brightness of the lit copy.

Not yet: more than one bounce, a proper UV unwrapper (it falls back to one chart per triangle). For leak-free probes see [Probe volume](#probe-volume-probes).

---

## LODs (`lods`)

**In one line:** the same mesh at fewer and fewer triangles, and the distance at which each copy can take over.

**Think of it as:** a statue seen from across a square. Nobody can tell it lost half its detail, so the game draws the lighter copy.

**Use it when:** a scene has many objects or detailed ones seen from far away.

**How it helps:** fewer triangles at a distance, so more objects fit in the frame time. UV and normal seams stay in place, so textures don't tear.

**How to use it:**
1. Drop a `.glb` and bake. The view shows each level with its triangle count and switch distance.
2. Load `lod0.glb` … `lodN.glb` and switch on the distances in `lods.json` (or its `MSFT_screencoverage` values, as screen fractions).

**Settings in plain words:**
- `levels`: how many lighter copies.
- `ratio`: how many triangles each copy keeps from the one before.
- `max_error`: how much the shape may change. A level that would pass it stops early and shows red.
- `lock_border`: keep open edges still, for tiles and meshes split in parts.
- `pixels`: how many pixels of change are allowed when a copy takes over (1080p, 60° view).

---

## Mesh maps (`meshmaps`)

**In one line:** textures that copy the surface of a detailed mesh onto a simple one.

**Think of it as:** a rubbing. You lay the simple mesh over the detailed one and record every bump, dent and shadow into its textures.

**Use it when:** you sculpted a detailed model and need a light one for the game that still looks detailed.

**How to use it:**
1. Put both meshes in one `.glb`, on top of each other. Name the detailed one `*_high` and the simple one `*_low`. The simple one needs UVs (TEXCOORD_0). With no `*_high`/`*_low` names, the whole file bakes onto itself: AO, bent normal, curvature, thickness and id are useful; normal and height come out flat.
2. Bake. If some texels find nothing, raise `ray_distance`. The view shows the simple mesh with its maps: `normal map`, `POM` (bumps shift with the camera) or `silhouette POM` (bumps also break the outline). The depth slider scales the relief.
3. Use the files:
   - `meshmaps.normal.png` (tangent space, +Y, MikkTSpace), `height`, `ao`, `bent`, `curvature`, `thickness`, `id` PNGs, all padded past the UV edges.
   - `meshmaps.cone.png`: a relaxed cone map from the height, for parallax occlusion mapping.
   - `meshmaps.glb`: the simple mesh with the normal and AO maps on, MikkTSpace tangents and a `_CURVATURE` value per vertex (for silhouette POM).
   - `meshmaps.height.f32.bin`: the height in scene units; `meshmaps.json`: ranges and how each map is packed.

**Settings in plain words:**
- `resolution`: texture size.
- `ray_distance`: how far apart the two meshes may be. 0 picks 2% of the mesh size.
- `rays`: rays per texel for AO, bent normal and thickness. More is smoother and slower.
- `occlusion_distance`: how far a blocker can be and still darken. 0 picks 25% of the mesh size.
- `padding`: how many texels each map grows past the UV edges, so filtering and mips never show seams.
- `cone_size`: cone map size. Bigger takes much longer.

---

## Impostors (`impostor`)

**In one line:** a mesh photographed from many angles, so far away it can be drawn as one flat card.

**Think of it as:** a cardboard cut-out that turns to show the right photo wherever you stand.

**Use it when:** many copies of a detailed mesh (trees, rocks, props) sit far from the camera. The impostor can be the last LOD.

**How to use it:**
1. Drop a `.glb` and bake. Before any bake the view shows octim's gnome sample.
2. The view draws the impostor in a field of 1 to 1,000,000 copies, with the source mesh beside it. Toggle the 3-view blend, silhouette strips and depth parallax; debug shows the card, the strips of the nearest view and the baked viewpoints. Drag to orbit, scroll to zoom.
3. Load `impostor.glb` (`OCTIM_octahedral_impostor`) with octim-web. `impostor_half.glb` is the phone version.

**Settings in plain words:**
- `grid`: views per side; grid² pictures in total.
- `cell`: pixels per picture.
- `layout`: `hemi` for things seen from above, `full` for every direction.
- `samples`: samples per pixel; more gives smoother edges.
- `alpha_cutoff`: how much coverage a pixel needs to be drawn.
- `half`: also write the half-resolution file.

Not yet: WebP and KTX2 output.

---

## Vertex animation textures (`vat`)

**In one line:** an animation recorded into a texture, so the GPU plays it without a skeleton.

**Think of it as:** a flip-book. Each row is one frame, and the shader flips through the pages.

**Use it when:** you draw hundreds of animated copies, like a crowd or a flock.

**How to use it:**
1. Drop an animated `.glb` and bake. The view plays 100 copies in one draw call, each on its own clip.
2. Use the files:
   - `vat.glb`: the mesh at rest, with pivots in TEXCOORD_2 and hierarchy depth in TEXCOORD_3.
   - `vat_position.exr` + `vat_normal.exr` (vertex mode) or `vat_bones.exr` (bone mode): float textures.
   - `vat.json`: the clip table (first frame, frame count, fps) and texture layout.

**Settings in plain words:**
- `mode`: `vertex` records every vertex (works with morphs); `bone` records only the bones, much smaller.
- `fps`: frames recorded per second.
- `max_size`: largest texture side allowed. The bake stops before starting if it won't fit.
- `half`: half-precision floats; turn off for large meshes.

---

## 2D radiance cascades (`cascades`)

**In one line:** how light from glowing pixels spreads and gets blocked in a 2D scene.

**Think of it as:** turning the lights on in a floor plan and seeing where the glow reaches.

**Use it when:** a sprite or UI scene needs soft lighting and shadows from many lights.

**How to use it:**
1. Drop an RGBA image: opaque coloured pixels give light, opaque black blocks it, transparent is empty. With no input, a demo scene opens.
2. Paint lights, walls or erase in the view; it re-lights after each stroke.
3. Use `cascades.hdr` (linear HDR lightmap) in your engine; `cascades.png` is a tonemapped preview and `cascades.scene.png` the painted scene.

**Settings in plain words:**
- `cascades`: how many layers; 0 picks enough to cross the image.
- `spacing`: distance between probes; 1 is sharpest, higher is cheaper and softer.
- `rays`: rays per probe in the first layer.
- `intensity`: how bright the glowing pixels are.
- `max_size`: longest side of the lightmap.

---

## Probe volume (`probes`)

**In one line:** a grid of points that each remember the light arriving from every direction, and how far the nearest wall is.

**Think of it as:** little light meters hung all over a room. Anything placed nearby asks the closest meters how bright it should be, and ignores the ones on the other side of a wall.

**Use it when:** objects move through a scene and need bounce light that a lightmap can't give them.

**How to use it:**
1. Drop a `.glb` and bake (before any bake the view shows a demo room). Switch lighting between probes, flat sky and indirect only; overlay the probe spheres or a slice; turn visibility off to see what leaking would look like.
2. Load `probes.json` (grid layout) and the three float `.bin` atlases (irradiance, depth moments, probe offsets), and sample them with `probes.wgsl` or `probes.tsl.ts` (three.js).

**Settings in plain words:**
- `density`: probes along the scene's longest side.
- `rays`, `bounces`: rays per probe and how many times light bounces.
- `sun_*`, `sky_intensity`, `ground`: the light the scene gets.
- `albedo`: how much light surfaces bounce back.

Not yet: editing the probe box by hand (needs the 3D editor), textured albedo.

---

## Meshlets (`meshlets`)

**In one line:** a mesh split into small clusters, plus coarser versions of each patch, so a renderer draws just enough triangles.

**Think of it as:** a map with zoom levels: far away you see whole countries, up close individual streets, and each region switches on its own.

**Use it when:** a mesh is far too detailed to draw whole, or you are building a GPU-driven renderer.

**How to use it:**
1. Drop a mesh and bake (before any bake the view shows a dense knot). Colour by meshlet or LOD level, move the error slider to pick the cut, and freeze the camera to see what gets culled.
2. Use `meshlets.glb` (the mesh, indices in meshlet order), `meshlets.bin` (clusters, bounds, LOD tree) and `meshlets.json` (its byte layout).

**Settings in plain words:**
- `max_vertices`, `max_triangles`: cluster size limits.
- `cone_weight`: rounder clusters vs. better backface culling.
- `group`: how many clusters are simplified together per level.

---

## FFT ocean (`ocean`)

**In one line:** ocean wave tiles that repeat without seams, made from a real wave spectrum.

**Think of it as:** a photo of a patch of sea that you can lay down like floor tiles, or a short clip of it that loops.

**Use it when:** you need open water in a web scene.

**How to use it:**
1. No input: bake. The view tiles it 3×3 (shaded, normals, wireframe).
2. Use `ocean_disp.rgba32f.bin` (height and sideways push) and `ocean_normal.rgba32f.bin` or `ocean_normal.png` in your water shader.

**Settings in plain words:**
- `patch`, `size`: tile size in metres and in pixels.
- `wind`, `wind_dir`: how big the waves are and where they go.
- `choppy`: sharper crests; too much folds them over (foam).
- `frames`, `period`: a looping clip instead of one tile.
- `seed`: a different sea.

---

## Stochastic tiling (`stochastic`)

**In one line:** a texture prepared so a shader can repeat it with no visible tiles, keeping its colours.

**Think of it as:** shuffling small patches of the texture and blending them so nobody spots the pattern.

**Use it when:** a texture covers a big area and the repeats show.

**How to use it:**
1. Drop a texture and bake. The view shows plain tiling next to the stochastic version.
2. Use `stochastic_t.png` and `stochastic_lut.png` with Heitz & Neyret's blend; the colour basis is in the report.

**Settings in plain words:**
- `lut`: lookup width; 256 for 8-bit textures.
- `decorrelate`: blend in a colour space that avoids false colours.

---

## Cloud noise (`cloudnoise`)

**In one line:** two tileable 3D noise volumes, the base for raymarched clouds.

**Think of it as:** a block of cotton wool you can cut into any cloud, plus a finer one for wispy edges.

**Use it when:** you draw volumetric clouds or fog.

**How to use it:**
1. No input: bake. Look at slices per channel, or the cloud box (drag to orbit, cover slider).
2. Use `cloud_shape.png` (128³ as a 16×8 slice atlas) and `cloud_detail.png` (32³) as 3D textures.

**Settings in plain words:**
- `size`, `detail_size`: volume sides.
- `cells`, `detail_cells`: how big the cloud blobs are.
- `seed`: different clouds.

---

## Flow map (`flowmap`)

**In one line:** a texture of directions that swirl without piling up anywhere.

**Think of it as:** the currents in a river, frozen into an image.

**Use it when:** a surface should look like it flows: water, lava, magic smoke.

**How to use it:**
1. No input: bake. The view runs the flow on a test pattern.
2. Use `flowmap.png` (RG = direction) or `flowmap.rg32f.bin` with a two-phase flow shader.

**Settings in plain words:**
- `size`: tile side in pixels.
- `cells`, `octaves`: how many big eddies, and how many smaller swirls ride on them.
- `seed`: a different flow.
