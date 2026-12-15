import { convertFileSrc } from '@tauri-apps/api/core'
import { dispatch, gpu, read, storage } from '../../../../src/utils/gpu'
import { type Pixels, pngBytes, urlPixels } from '../../../../src/utils/pixels'
import type { WebModule } from '../../../../src/utils/webModules'
import { FLOOD, SEED } from '../sdf/bake'
import { jfaSteps } from '../sdf/jfa'
import { levels, type Opts, referenceError, rgbe, sceneOf, tonemap } from './rc'

// One cascade, top first: each entry (probe, ray k) traces its 4 child directions to the 4 bilinear upper probes
// (the "bilinear fix": each segment ends where that upper probe's interval starts, so no gap or overlap rings),
// then adds the upper radiance through the segment's transmittance. Same math as `cascadesCpu`.
const MERGE = /* wgsl */`
struct P { size: vec2f, grid: vec2f, up: vec2f, n: f32, s: f32, a: f32, b: f32, top: f32, cols: f32, count: f32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> scene: array<vec4f>;
@group(0) @binding(2) var<storage, read> flood: array<vec4f>;
@group(0) @binding(3) var<storage, read> upper: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> dst: array<vec4f>;
const TAU = 6.2831853;
// rgb of the first solid between o and e, a = 1 when none (the upper cascade shows through);
// sphere-traced on the JFA nearest-solid field, 1.42 px conservative for the pixel squares at both ends
fn trace(o: vec2f, e: vec2f) -> vec4f {
  let len = distance(o, e);
  let dir = (e - o) / max(len, 1e-6);
  var t = 0.0;
  for (var i = 0; i < 2048 && t < len; i++) {
    let q = o + dir * t;
    if (any(q < vec2f(0.0)) || any(q >= p.size)) { break; }
    let k = u32(q.y) * u32(p.size.x) + u32(q.x);
    let c = scene[k];
    if (c.a > 0.5) { return vec4f(c.rgb, 0.0); }
    let f = flood[k].xy;
    t += select(len, max(distance(f + 0.5, q) - 1.42, 0.5), f.x >= 0.0);
  }
  return vec4f(0.0, 0.0, 0.0, 1.0);
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let e = g.y * u32(p.cols) + g.x;
  if (g.x >= u32(p.cols) || e >= u32(p.count)) { return; }
  let n = u32(p.n);
  let k = e % n;
  let pr = e / n;
  let gw = u32(p.grid.x);
  let pos = (vec2f(f32(pr % gw), f32(pr / gw)) + 0.5) * p.s;
  let g2 = pos / (2.0 * p.s) - 0.5;
  let q0 = floor(g2);
  let f = g2 - q0;
  var sum = vec3f(0.0);
  for (var j = 0u; j < 4u; j++) {
    let child = 4u * k + j;
    let ang = (f32(child) + 0.5) * TAU / (4.0 * p.n);
    let dir = vec2f(cos(ang), sin(ang));
    for (var c = 0u; c < 4u; c++) {
      let o = vec2f(f32(c & 1u), f32(c >> 1u));
      let q = clamp(q0 + o, vec2f(0.0), p.up - 1.0);
      let w = mix(1.0 - f.x, f.x, o.x) * mix(1.0 - f.y, f.y, o.y);
      let r = trace(pos + dir * p.a, (q + 0.5) * 2.0 * p.s + dir * p.b);
      var u = vec3f(0.0);
      if (p.top < 0.5) { u = upper[(u32(q.y) * u32(p.up.x) + u32(q.x)) * 4u * n + child].rgb; }
      sum += w * (r.rgb + r.a * u);
    }
  }
  dst[e] = vec4f(sum * 0.25, 1.0);
}`
// mean radiance per pixel: cascade 0 bilinear between probes, averaged over its rays
const GATHER = /* wgsl */`
struct P { size: vec2f, grid: vec2f, n: f32, s: f32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> c0: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> dst: array<vec4f>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  if (any(vec2f(g.xy) >= p.size)) { return; }
  let g0 = (vec2f(g.xy) + 0.5) / p.s - 0.5;
  let q0 = floor(g0);
  let f = g0 - q0;
  let n = u32(p.n);
  var sum = vec3f(0.0);
  for (var c = 0u; c < 4u; c++) {
    let o = vec2f(f32(c & 1u), f32(c >> 1u));
    let q = clamp(q0 + o, vec2f(0.0), p.grid - 1.0);
    let w = mix(1.0 - f.x, f.x, o.x) * mix(1.0 - f.y, f.y, o.y);
    let base = (u32(q.y) * u32(p.grid.x) + u32(q.x)) * n;
    for (var k = 0u; k < n; k++) { sum += w * c0[base + k].rgb; }
  }
  dst[g.y * u32(p.size.x) + g.x] = vec4f(sum / p.n, 1.0);
}`

export type RcOpts = Opts & { intensity: number }

/** Scenes painted in the Screen, by input path: a bake of that input lights the painted scene. */
export const edits = new Map<string, Pixels>()

/** The input image, downsampled so its longest side is at most `max`. */
export async function loadScene(input: string, max: number) {
  const url = convertFileSrc(input)
  const px = await urlPixels(url)
  const k = max / Math.max(px.width, px.height)
  return k < 1 ? urlPixels(url, Math.round(px.width * k), Math.round(px.height * k)) : px
}

/** Radiance cascades on the GPU: mean radiance per pixel (rgba f32), plus the scene cells and the cascade stack. */
export async function radiance(px: Pixels, o: RcOpts) {
  const { width: w, height: h } = px
  const cells = sceneOf(px, o.intensity)
  const L = levels(w, h, o)
  const d = await gpu()
  const size = Math.max(...L.map(l => l.count)) * 16
  const bufs = [storage(d, cells), storage(d, cells.filter((_, i) => i % 4 === 3)), storage(d, w * h * 16), storage(d, w * h * 16), storage(d, size), storage(d, size), storage(d, w * h * 16)]
  const [scene, mask, fa, fb, ca, cb, out] = bufs
  let ms = 0
  try {
    // M10's jump flood, solids as seeds: the nearest solid per pixel turns every march into sphere tracing
    ms += await dispatch(d, SEED, [w, h, 0, 0], [mask, fa], w, h)
    const steps = jfaSteps(w, h)
    for (const [i, k] of steps.entries()) ms += await dispatch(d, FLOOD, [w, h, k, 0], i % 2 ? [fb, fa] : [fa, fb], w, h)
    const flood = steps.length % 2 ? fb : fa
    const cols = Math.ceil(w / o.spacing) * o.rays
    // shortcut: one dispatch per cascade (no slicing); fine up to 1024² × 16 rays, slice like conemap if bigger scenes TDR
    for (let i = L.length - 1; i >= 0; i--) {
      const l = L[i]
      ms += await dispatch(d, MERGE, [w, h, ...l.grid, ...l.up, l.n, l.s, l.a, l.b, +(i === L.length - 1), cols, l.count], [scene, flood, i % 2 ? ca : cb, i % 2 ? cb : ca], cols, Math.ceil(l.count / cols))
    }
    ms += await dispatch(d, GATHER, [w, h, ...L[0].grid, L[0].n, L[0].s], [ca, out], w, h)
    return { rgb: new Float32Array(await read(d, out)), cells, levels: L, ms }
  }
  finally {
    bufs.forEach(b => b.destroy())
  }
}

export default {
  info: {
    id: 'cascades',
    editor: true,
    live: true,
    inputs: ['png', 'webp'],
    outputs: ['hdr', 'png'],
    options: {
      properties: {
        cascades: { description: 'Cascade count; 0 = the fewest whose rays reach across the image diagonal. Each cascade reaches 4× farther than the last.', type: 'integer', minimum: 0, maximum: 8, default: 0 },
        spacing: { description: 'Cascade 0 probe spacing in pixels. 1 is exact per pixel; 2 or 4 is 4× or 16× cheaper and softer.', type: 'integer', minimum: 1, maximum: 8, default: 1 },
        rays: { description: 'Cascade 0 rays per probe; each cascade has 4× more. More rays sharpen small far lights.', type: 'integer', minimum: 4, maximum: 16, default: 4 },
        intensity: { description: 'Emission multiplier: RGB of opaque pixels is linear emission × this (black opaque = occluder, transparent = empty).', type: 'number', minimum: 0, maximum: 64, default: 4 },
        max_size: { description: 'Longest lightmap side; larger inputs are downsampled.', type: 'integer', minimum: 32, maximum: 1024, default: 512 },
      },
    },
  },

  async run({ input, options: o, step, log }) {
    const px = edits.get(input) ?? await loadScene(input, o.max_size)
    await step(0.1)
    const { width: w, height: h } = px
    const { rgb, cells, levels: L, ms } = await radiance(px, o as RcOpts)
    log(`${L.length} cascades, ${L.at(-1)!.n} rays at the top, reach ${L.at(-1)!.b.toFixed(0)} px · ${ms.toFixed(1)} ms GPU`)
    await step(0.8)
    const err = referenceError(cells, w, h, rgb)
    log(`brute-force check: ${(err * 100).toFixed(1)}% mean error on 16 px × 256 rays`)
    const files: Record<string, Uint8Array> = { 'cascades.hdr': rgbe(w, h, rgb), 'cascades.png': await pngBytes(tonemap(w, h, rgb)) }
    if (edits.has(input)) files['cascades.scene.png'] = await pngBytes(px)
    await step(1)
    return {
      data: { hdr: 'cascades.hdr', png: 'cascades.png', width: w, height: h, cascades: L.length, top_rays: L.at(-1)!.n, reach_px: Math.round(L.at(-1)!.b), gpu_ms: +ms.toFixed(2), reference_error: +err.toFixed(4) },
      files,
    }
  },
} satisfies WebModule
