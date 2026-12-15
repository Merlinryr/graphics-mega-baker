# MSDF glyphs (`msdf`)

Bakes a font's characters into a distance-field atlas: a PNG plus a JSON file in the msdf-atlas-gen format. A shader samples the distance and gets sharp text at any size, so one atlas covers every text size.

Source: [modules/msdf/src/lib.rs](../../modules/msdf/src/lib.rs). Distance fields come from `fdsm` (a Rust port of msdfgen). Options: `mode` (`sdf`, `psdf`, `msdf`, `mtsdf`), `charset`, `glyph_size`, `distance_range`, `atlas_size`.

The web UI turns text into quads with [layout.ts](../../modules/msdf/ui/msdf/layout.ts): one quad per visible glyph, with kerning applied.

## Modes

| Mode | Channels | Use it for |
|---|---|---|
| `sdf` | 1 (true distance) | Soft shadows, glows, simple outlines |
| `psdf` | 1 (pseudo-distance) | Like `sdf`, with smoother curves at the cost of corners |
| `msdf` | 3 (RGB) | Sharp corners at any size. Default. |
| `mtsdf` | RGB + true SDF in alpha | Sharp corners plus effects that need the true distance |

## Use cases

### 1. Crisp text at any scale (HUD, labels, world text)
- **How:** Bake with `msdf`. In the fragment shader, take the median of R, G and B, compare it to 0.5, and use `fwidth` to set the edge width. Draw one textured quad per glyph (or instance them).
- **Point:** Text stays sharp when zoomed in or out, and you don't need an atlas per font size. One atlas serves all sizes from tiny HUD text to big world signs.

### 2. Outlines, shadows and glows at no extra cost
- **How:** Shift the threshold in the shader for an outline (an offset from 0.5), or blur the distance for a glow. Use `sdf` or `mtsdf` if you need the true distance.
- **Point:** Effects are one extra shader op per pixel, not extra draw passes or pre-rendered outlined glyphs.

### 3. Antialiasing that holds up when rotated or scaled
- **How:** Tune `distance_range` (atlas pixels of range around the edge). Use a larger range for effects that need more room, and a small one for plain text.
- **Point:** The range sets how wide the transition band is, so edges stay smooth under rotation and scaling, where a bitmap font aliases.

### 4. Smaller memory for many font sizes
- **How:** Bake once at one `glyph_size` (e.g. 32 px per em). Keep `atlas_size` at a power of two and trim `charset` to the characters you use.
- **Point:** A bitmap font needs one atlas per size. A single MSDF atlas replaces them all. Trimming the charset keeps the atlas small.

### 5. Drop-in with existing text libraries
- **How:** Load the JSON in any renderer that reads msdf-atlas-gen output (glyph boxes, advances, kerning, line height).
- **Point:** The format is a standard, so you can reuse the layout and shader code that already reads it.

### 6. Layout in the UI and in your engine
- **How:** Use `layout()` from `layout.ts` (or the equivalent in your engine) to turn a string into glyph quads in em units, with kerning.
- **Point:** Text layout (advance, kerning, wrap) runs on the CPU once per string change. Cache the quads and update only when the text changes.

## Gotchas

- `msdf` corners can break on heavy stylised glyphs. Compare against `mtsdf` or `sdf` if you see artifacts.
- The charset must include every character the text uses. Missing ones are reported and not drawn.
