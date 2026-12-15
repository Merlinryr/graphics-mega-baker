import { dispatch, gpu, read, sliced, storage } from '../../../../src/utils/gpu'
import type { WebModule } from '../../../../src/utils/webModules'
import { png } from '../impostor/octim'
import { atlas, check } from './volume'

// Schneider, "The Real-time Volumetric Cloudscapes of Horizon Zero Dawn" (SIGGRAPH 2015): shape = Perlin-Worley in R and Worley fBm at
// rising frequency in GBA; detail = Worley fBm in RGB. Every lattice wraps at the tile, so each volume tiles in x, y and z.
// Writes RGBA8 straight into the slice atlas (voxel() in volume.ts).
const NOISE = /* wgsl */`
struct P { size: f32, z0: f32, cells: f32, seed: f32, cols: f32, detail: f32, octaves: f32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read_write> dst: array<u32>;
fn pcg3(v0: vec3u) -> vec3u { // Jarzynski & Olano 2020
  var v = v0 * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
// one random vec3 per lattice cell, wrapped at the period; the period and seed decorrelate octaves and bakes
fn rand3(c: vec3i, period: i32) -> vec3f {
  let w = vec3u((c % period + period) % period);
  return vec3f(pcg3(w ^ vec3u(u32(period) * 0x9E3779B9u, u32(p.seed) * 0x85EBCA6Bu, u32(period) << 20u))) / 4294967295.0;
}
fn worley(q: vec3f, f: f32) -> f32 { // 1 − distance to the nearest feature point, in cells
  let x = q * f;
  let c = vec3i(floor(x));
  let r = fract(x);
  var d = 1e9;
  for (var k = -1; k <= 1; k++) { for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let o = vec3i(i, j, k);
    let v = vec3f(o) + rand3(c + o, i32(f)) - r;
    d = min(d, dot(v, v));
  } } }
  return 1.0 - min(sqrt(d), 1.0);
}
fn worleyFbm(q: vec3f, f: f32) -> f32 { return worley(q, f) * 0.625 + worley(q, 2.0 * f) * 0.25 + worley(q, 4.0 * f) * 0.125; }
fn grad(c: vec3i, period: i32, r: vec3f) -> f32 { return dot(normalize(rand3(c, period) * 2.0 - 1.0 + 1e-6), r); }
fn perlin(q: vec3f, f: f32) -> f32 { // gradient noise, quintic fade, ~[−1, 1]
  let x = q * f;
  let c = vec3i(floor(x));
  let r = fract(x);
  let u = r * r * r * (r * (r * 6.0 - 15.0) + 10.0);
  let pi = i32(f);
  let e = vec2i(0, 1);
  let x0 = mix(mix(grad(c, pi, r), grad(c + e.yxx, pi, r - vec3f(1, 0, 0)), u.x),
               mix(grad(c + e.xyx, pi, r - vec3f(0, 1, 0)), grad(c + e.yyx, pi, r - vec3f(1, 1, 0)), u.x), u.y);
  let x1 = mix(mix(grad(c + e.xxy, pi, r - vec3f(0, 0, 1)), grad(c + e.yxy, pi, r - vec3f(1, 0, 1)), u.x),
               mix(grad(c + e.xyy, pi, r - vec3f(0, 1, 1)), grad(c + e.yyy, pi, r - vec3f(1, 1, 1)), u.x), u.y);
  return mix(x0, x1, u.z);
}
fn remap(x: f32, a: f32, b: f32, c: f32, d: f32) -> f32 { return c + (x - a) / (b - a) * (d - c); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let s = u32(p.size);
  let y = g.y % s;
  let z = u32(p.z0) + g.y / s;
  if (g.x >= s || z >= s) { return; }
  let q = (vec3f(f32(g.x), f32(y), f32(z)) + 0.5) / p.size;
  let f = p.cells;
  var v: vec4f;
  if (p.detail > 0.5) {
    v = vec4f(worleyFbm(q, f), worleyFbm(q, 2.0 * f), worleyFbm(q, 4.0 * f), 1.0);
  } else {
    var pf = 0.0;
    var amp = 1.0;
    var ff = f;
    for (var o = 0; o < i32(p.octaves); o++) { pf += amp * perlin(q, ff); amp *= 0.5; ff *= 2.0; }
    let billow = min(abs(pf), 1.0);
    let w = worleyFbm(q, f);
    v = vec4f(remap(billow, 0.0, 1.0, w, 1.0), w, worleyFbm(q, 2.0 * f), worleyFbm(q, 4.0 * f));
  }
  let cols = u32(p.cols);
  dst[((z / cols) * s + y) * cols * s + (z % cols) * s + g.x] = pack4x8unorm(saturate(v));
}`

export default {
  info: {
    id: 'cloudnoise',
    inputs: [],
    outputs: ['png'],
    live: true,
    options: {
      properties: {
        size: { description: 'Shape volume side (Horizon Zero Dawn: 128).', type: 'integer', enum: [32, 64, 128, 256], default: 128 },
        cells: { description: 'Worley cells across the shape tile at its lowest frequency (G); B and A double it twice.', type: 'integer', minimum: 1, maximum: 16, default: 4 },
        detail_size: { description: 'Detail volume side (Horizon Zero Dawn: 32).', type: 'integer', enum: [16, 32, 64], default: 32 },
        detail_cells: { description: 'Worley cells across the detail tile at its lowest frequency (R).', type: 'integer', minimum: 1, maximum: 8, default: 2 },
        seed: { description: 'Noise seed; same seed, same clouds.', type: 'integer', minimum: 0, maximum: 9999, default: 1 },
      },
    },
  },

  async run({ options: o, step, log }) {
    const d = await gpu()
    const volumes = [{ name: 'shape', size: o.size as number, cells: o.cells as number, detail: 0 }, { name: 'detail', size: o.detail_size as number, cells: o.detail_cells as number, detail: 1 }]
    const files: Record<string, Uint8Array> = {}
    const report: Record<string, unknown> = {}
    let done = 0
    const total = volumes.reduce((n, v) => n + v.size, 0)
    for (const v of volumes) {
      const a = atlas(v.size)
      // Perlin octaves up to ~2 voxels per cell
      const octaves = Math.max(1, Math.min(7, Math.log2(v.size / (2 * v.cells)) + 1))
      const buf = storage(d, a.width * a.height * 4)
      let ms: number
      let bytes: Uint8Array
      try {
        ms = await sliced(v.size, 8, (z0, count) => dispatch(d, NOISE, [v.size, z0, v.cells, o.seed, a.cols, v.detail, octaves], [buf], v.size, v.size * count), p => step((done + p * v.size) / total * 0.9))
        bytes = new Uint8Array(await read(d, buf))
      }
      finally {
        buf.destroy()
      }
      done += v.size
      const stats = []
      for (let c = 0; c < (v.detail ? 3 : 4); c++) {
        stats.push(check(bytes, v.size, c))
        await step(done / total * 0.9)
      }
      const flat = stats.findIndex(c => c.hi - c.lo < 16)
      if (flat >= 0) throw new Error(`${v.name} channel ${'RGBA'[flat]} is nearly constant: change the cells`)
      const seam = Math.max(...stats.map(c => c.seam))
      log(`${v.name} ${v.size}³ in ${ms.toFixed(0)} ms GPU · ${a.cols}×${a.rows} atlas · seam ${seam.toFixed(2)}`)
      files[`cloud_${v.name}.png`] = await png({ data: new Uint8ClampedArray(bytes.buffer), width: a.width, height: a.height })
      report[v.name] = { png: `cloud_${v.name}.png`, size: v.size, cells: v.cells, cols: a.cols, rows: a.rows, gpu_ms: +ms.toFixed(1), seam_ratio: +seam.toFixed(3), range: stats.map(c => [c.lo, c.hi]) }
    }
    await step(1)
    return {
      data: { ...report, layout: 'slice z at column z % cols, row floor(z / cols); straight RGBA8. shape: R Perlin-Worley, GBA Worley fBm ×1 ×2 ×4. detail: RGB Worley fBm ×1 ×2 ×4' },
      files,
    }
  },
} satisfies WebModule
