import { convertFileSrc } from '@tauri-apps/api/core'
import { dispatch, gpu, read, sliced, storage } from '../../../../src/utils/gpu'
import { planes, pngBytes, urlPixels } from '../../../../src/utils/pixels'
import type { WebCtx, WebModule } from '../../../../src/utils/webModules'

// For each texel, the widest upward cone (horizontal/vertical, uv per unit height) that no taller texel pierces (Dummer 2006).
// Relaxed (Policarpo & Oliveira 2007): a ray may enter the surface once inside the cone, so only taller texels on a slope
// falling away from the apex (where a ray can leave the surface again) bound it.
// One slice of source texels per dispatch, sized to ~4 ms, so a 4-billion-pair bake never stalls a frame.
const CONE = /* wgsl */`
struct P { size: f32, first: f32, count: f32, tile: f32, relaxed: f32, pad: f32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> h: array<f32>;
@group(0) @binding(2) var<storage, read_write> cone: array<f32>;
@group(0) @binding(3) var<storage, read> grad: array<vec2f>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let n = u32(p.size);
  if (g.x >= n || g.y >= n) { return; }
  let i = g.y * n + g.x;
  let hp = h[i];
  var best = cone[i];
  for (var j = u32(p.first); j < min(n * n, u32(p.first + p.count)); j++) {
    let dh = h[j] - hp;
    if (dh <= 0.0) { continue; }
    var dd = vec2f(f32(j % n), f32(j / n)) - vec2f(g.xy);
    if (p.tile > 0.5) { dd -= p.size * round(dd / p.size); }
    if (p.relaxed > 0.5 && dot(grad[j], dd) >= 0.0) { continue; }
    best = min(best, length(dd) / p.size / dh);
  }
  cone[i] = best;
}`

/** Cone ratios (uv per unit height, 1 = unbounded) for an n×n height map in [0, 1]. */
export async function coneMap(h: Float32Array, n: number, tile: boolean, relaxed: boolean, step: WebCtx['step']) {
  const at = (x: number, y: number) => h[(tile ? (y + n) % n : Math.min(n - 1, Math.max(0, y))) * n + (tile ? (x + n) % n : Math.min(n - 1, Math.max(0, x)))]
  const grad = new Float32Array(n * n * 2)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) grad.set([at(x + 1, y) - at(x - 1, y), at(x, y + 1) - at(x, y - 1)], (y * n + x) * 2)
  const d = await gpu()
  const bufs = [storage(d, h), storage(d, new Float32Array(n * n).fill(1)), storage(d, grad)]
  let slices = 0
  try {
    // first slice ~8M texel pairs, then resized from its measured time
    const ms = await sliced(n * n, Math.max(1, Math.floor(2 ** 23 / (n * n))), (first, count) => (slices++, dispatch(d, CONE, [n, first, count, tile ? 1 : 0, relaxed ? 1 : 0, 0], bufs, n, n)), step)
    return { cone: new Float32Array(await read(d, bufs[1])), ms, slices }
  }
  finally {
    bufs.forEach(b => b.destroy())
  }
}

export default {
  info: {
    id: 'conemap',
    inputs: ['png', 'jpg', 'jpeg', 'webp'],
    outputs: ['png'],
    options: {
      properties: {
        size: { description: 'Square output side. The bake is O(n⁴): 256 takes seconds, 512 a minute.', type: 'integer', minimum: 32, maximum: 512, default: 256 },
        invert: { description: 'The source is a depth map (white is deep) rather than a height map.', type: 'boolean', default: false },
        tile: { description: 'Measure distances on the torus, for tiling textures.', type: 'boolean', default: true },
        relaxed: { description: 'Relaxed cones (Policarpo & Oliveira): wider, so fewer steps, but the march may overshoot once and needs a binary search to finish.', type: 'boolean', default: false },
      },
    },
  },

  async run({ input, options: o, step, log }) {
    const n = o.size as number
    const px = await urlPixels(convertFileSrc(input), n, n)
    const h = new Float32Array(n * n)
    for (let i = 0; i < n * n; i++) {
      const v = (0.2126 * px.data[i * 4] + 0.7152 * px.data[i * 4 + 1] + 0.0722 * px.data[i * 4 + 2]) / 255
      h[i] = o.invert ? 1 - v : v
    }
    const { cone, ms, slices } = await coneMap(h, n, o.tile, o.relaxed, p => step(p * 0.95))
    log(`${slices} slices, ${ms.toFixed(1)} ms GPU`)
    const sq = cone.map(Math.sqrt) // sqrt spends the 8 bits where narrow cones need them
    const mean = cone.reduce((a, b) => a + b, 0) / cone.length
    await step(1)
    return {
      data: { png: 'conemap.png', size: n, relaxed: o.relaxed, gpu_ms: +ms.toFixed(1), slices, mean_cone: +mean.toFixed(4), layout: `R height · G sqrt(${o.relaxed ? 'relaxed ' : ''}cone ratio) · B height` },
      files: { 'conemap.png': await pngBytes(planes(n, n, h, sq, h)) },
    }
  },
} satisfies WebModule
