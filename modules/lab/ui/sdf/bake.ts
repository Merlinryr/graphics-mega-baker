import { convertFileSrc } from '@tauri-apps/api/core'
import { dispatch, gpu, read, storage } from '../../../../src/utils/gpu'
import { planes, pngBytes, urlPixels } from '../../../../src/utils/pixels'
import type { WebModule } from '../../../../src/utils/webModules'
import { jfaSteps, nearestError } from './jfa'

const HEAD = /* wgsl */`
struct P { size: vec2f, k: f32, spread: f32 }
@group(0) @binding(0) var<uniform> p: P;
fn id(q: vec2i) -> u32 { return u32(q.y) * u32(p.size.x) + u32(q.x); }
`
// xy: nearest inside pixel, zw: nearest outside pixel, -1 when none found yet
export const SEED = `${HEAD}
@group(0) @binding(1) var<storage, read> mask: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<vec4f>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let q = vec2i(g.xy);
  if (any(vec2f(q) >= p.size)) { return; }
  let f = vec2f(q);
  dst[id(q)] = select(vec4f(-1.0, -1.0, f), vec4f(f, -1.0, -1.0), mask[id(q)] > 0.5);
}`
export const FLOOD = `${HEAD}
@group(0) @binding(1) var<storage, read> src: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> dst: array<vec4f>;
fn closer(best: vec2f, c: vec2f, f: vec2f) -> vec2f {
  if (c.x < 0.0) { return best; }
  if (best.x < 0.0 || distance(c, f) < distance(best, f)) { return c; }
  return best;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let q = vec2i(g.xy);
  if (any(vec2f(q) >= p.size)) { return; }
  let f = vec2f(q);
  var b = src[id(q)];
  let k = i32(p.k);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let n = q + vec2i(x, y) * k;
      if (any(n < vec2i(0)) || any(vec2f(n) >= p.size)) { continue; }
      let c = src[id(n)];
      b = vec4f(closer(b.xy, c.xy, f), closer(b.zw, c.zw, f));
    }
  }
  dst[id(q)] = b;
}`
// signed distance, half-pixel corrected, mapped so 0.5 is the edge and inside is > 0.5 (same convention as msdf)
const ENCODE = `${HEAD}
@group(0) @binding(1) var<storage, read> src: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let q = vec2i(g.xy);
  if (any(vec2f(q) >= p.size)) { return; }
  let s = src[id(q)];
  let f = vec2f(q);
  let far = length(p.size);
  let dIn = select(far, distance(s.xy, f), s.x >= 0.0);
  let dOut = select(far, distance(s.zw, f), s.z >= 0.0);
  let sd = select(dIn - 0.5, 0.5 - dOut, dIn == 0.0);
  dst[id(q)] = clamp(0.5 - sd / (2.0 * p.spread), 0.0, 1.0);
}`

export default {
  info: {
    id: 'sdf',
    inputs: ['png', 'jpg', 'jpeg', 'webp'],
    outputs: ['png'],
    options: {
      properties: {
        source: { description: 'Which channel is the shape: `alpha` for cut-outs, `luma` for black-on-white art.', type: 'string', enum: ['alpha', 'luma'], default: 'alpha' },
        threshold: { description: 'Values above this are inside the shape.', type: 'number', minimum: 0.01, maximum: 0.99, default: 0.5 },
        spread: { description: 'Distance in output pixels that maps to the full 0–1 range on each side of the edge.', type: 'integer', minimum: 1, maximum: 64, default: 8 },
        max_size: { description: 'Longest output side; larger sources are downsampled before flooding.', type: 'integer', minimum: 32, maximum: 4096, default: 1024 },
      },
    },
  },

  // Jump flooding (Rong & Tan 2006) both ways at once, plus one extra k=1 pass (JFA+1) for the last-pixel errors.
  async run({ input, options: o, step, log }) {
    const probe = await urlPixels(convertFileSrc(input))
    const k = Math.min(1, o.max_size / Math.max(probe.width, probe.height))
    const px = k < 1 ? await urlPixels(convertFileSrc(input), Math.round(probe.width * k), Math.round(probe.height * k)) : probe
    const { width: w, height: h } = px
    const mask = new Float32Array(w * h)
    for (let i = 0; i < w * h; i++) {
      const [r, g, b, a] = px.data.subarray(i * 4, i * 4 + 4)
      mask[i] = (o.source === 'alpha' ? a / 255 : (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255) > o.threshold ? 1 : 0
    }

    const d = await gpu()
    const p = (kk: number) => [w, h, kk, o.spread]
    const bufs = [storage(d, w * h * 16), storage(d, w * h * 16), storage(d, mask), storage(d, w * h * 4)]
    const [a, b, m, out] = bufs
    let ms = 0
    let sdf: Float32Array
    let seeds: Float32Array
    const steps = jfaSteps(w, h)
    try {
      ms += await dispatch(d, SEED, p(0), [m, a], w, h)
      for (const [i, kk] of steps.entries()) {
        const t = await dispatch(d, FLOOD, p(kk), i % 2 ? [b, a] : [a, b], w, h)
        log(`flood k=${kk}  ${t.toFixed(2)} ms`)
        ms += t
        await step((i + 1) / (steps.length + 2))
      }
      const last = steps.length % 2 ? b : a
      ms += await dispatch(d, ENCODE, p(0), [last, out], w, h)
      sdf = new Float32Array(await read(d, out))
      seeds = new Float32Array(await read(d, last))
    }
    finally {
      bufs.forEach(x => x.destroy())
    }
    const err = nearestError(mask, seeds, w, h)
    log(`brute-force check on ${err.samples} px: max ${err.max.toFixed(3)} px, mean ${err.mean.toFixed(4)} px`)
    await step(1)
    return {
      data: { png: 'sdf.png', width: w, height: h, spread: o.spread, passes: steps.length + 2, gpu_ms: +ms.toFixed(2), jfa_max_error_px: +err.max.toFixed(3), jfa_mean_error_px: +err.mean.toFixed(4), coverage: +(mask.reduce((a, b) => a + b, 0) / mask.length).toFixed(4) },
      files: { 'sdf.png': await pngBytes(planes(w, h, sdf)) },
    }
  },
} satisfies WebModule
