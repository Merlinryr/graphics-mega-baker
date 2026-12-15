import { dispatch, gpu, read, storage } from '../../../../src/utils/gpu'
import { planes, pngBytes } from '../../../../src/utils/pixels'
import type { WebModule } from '../../../../src/utils/webModules'
import { seamRatio } from '../seam'
import { initial } from './ocean'

const PI = 'const PI = 3.14159265358979;'
// spectrum() in ocean.ts: h(k, t) times each packed field's multiplier
const SPECTRUM = /* wgsl */`${PI}
struct P { n: f32, size: f32, t: f32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> h0: array<vec4f>;
@group(0) @binding(2) var<storage, read> omega: array<f32>;
@group(0) @binding(3) var<storage, read_write> dst: array<vec2f>;
fn cmul(a: vec2f, b: vec2f) -> vec2f { return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let n = u32(p.n);
  if (g.x >= n || g.y >= n) { return; }
  let i = g.y * n + g.x;
  let idx = vec2f(vec2i(g.xy) - select(vec2i(0), vec2i(i32(n)), g.xy >= vec2u(n / 2u)));
  let k = idx * 2.0 * PI / p.size;
  let len = length(k);
  let ik = select(0.0, 1.0 / len, len > 0.0);
  let e = vec2f(cos(omega[i] * p.t), sin(omega[i] * p.t));
  let h = cmul(h0[i].xy, e) + cmul(h0[i].zw, vec2f(e.x, -e.y));
  let nn = n * n;
  dst[i] = cmul(vec2f(1.0 - k.x, 0.0), h);
  dst[nn + i] = cmul(vec2f(k.x * ik, k.y), h);
  dst[2u * nn + i] = cmul(vec2f(0.0, (k.x * k.x - k.y) * ik), h);
  dst[3u * nn + i] = cmul(vec2f(k.y * k.y * ik, k.x * k.y * ik), h);
}`
// stage() in ocean.ts: one radix-2 Stockham pass of the inverse DFT, 4 fields, rows or columns
const FFT = /* wgsl */`${PI}
struct P { n: f32, ns: f32, cols: f32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> src: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> dst: array<vec2f>;
fn at(base: u32, line: u32, i: u32, n: u32) -> u32 { return base + select(line * n + i, i * n + line, p.cols > 0.5); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let n = u32(p.n);
  let ns = u32(p.ns);
  let hn = n / 2u;
  if (g.x >= hn || g.y >= 4u * n) { return; }
  let base = (g.y / n) * n * n;
  let line = g.y % n;
  let j = g.x;
  let k = j % ns;
  let w = vec2f(cos(PI * f32(k) / f32(ns)), sin(PI * f32(k) / f32(ns)));
  let a = src[at(base, line, j, n)];
  let c = src[at(base, line, j + hn, n)];
  let b = vec2f(c.x * w.x - c.y * w.y, c.x * w.y + c.y * w.x);
  let d = (j / ns) * 2u * ns + k;
  dst[at(base, line, d, n)] = a + b;
  dst[at(base, line, d + ns, n)] = a - b;
}`
// x' = x + λD (eq. 44, λ < 0 sharpens crests), normal = ∂P/∂z × ∂P/∂x, Jacobian J (eq. 45: < 0 where the surface folds, foam)
const ASSEMBLE = /* wgsl */`
struct P { n: f32, lambda: f32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> f: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> disp: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> nrm: array<vec4f>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let n = u32(p.n);
  if (g.x >= n || g.y >= n) { return; }
  let i = g.y * n + g.x;
  let nn = n * n;
  let a = f[i];           // h, ∂h/∂x
  let b = f[nn + i];      // ∂h/∂z, Dx
  let c = f[2u * nn + i]; // Dz, ∂Dx/∂x
  let d = f[3u * nn + i]; // ∂Dz/∂z, ∂Dx/∂z
  let l = p.lambda;
  let px = vec3f(1.0 + l * c.y, a.y, l * d.y);
  let pz = vec3f(l * d.y, b.x, 1.0 + l * d.x);
  disp[i] = vec4f(l * b.y, a.x, l * c.x, 0.0);
  nrm[i] = vec4f(normalize(cross(pz, px)), px.x * pz.z - px.z * pz.x);
}`

export default {
  info: {
    id: 'ocean',
    inputs: [],
    outputs: ['bin', 'png'],
    live: true,
    options: {
      properties: {
        size: { description: 'Grid side (FFT size, a power of two).', type: 'integer', enum: [64, 128, 256, 512], default: 256 },
        patch: { description: 'Tile side in metres: the tile repeats every this many metres.', type: 'number', minimum: 10, maximum: 2000, default: 200 },
        wind: { description: 'Wind speed in m/s; the largest waves grow with its square (L = V²/g).', type: 'number', minimum: 1, maximum: 40, default: 10 },
        wind_dir: { description: 'Wind direction in degrees from +X toward +Z.', type: 'number', minimum: 0, maximum: 360, default: 30 },
        amplitude: { description: 'Phillips constant A (0.0081 is the oceanographic value).', type: 'number', minimum: 0.0001, maximum: 0.1, default: 0.0081 },
        choppy: { description: 'Horizontal displacement scale |λ|: 0 is a pure heightfield, ~1 sharpens crests, more folds them (foam).', type: 'number', minimum: 0, maximum: 3, default: 1 },
        time: { description: 'Time in seconds of the single tile (frames = 1).', type: 'number', minimum: 0, maximum: 1000, default: 0 },
        frames: { description: 'Frames of a seamless loop; 1 writes one tile at `time`.', type: 'integer', minimum: 1, maximum: 128, default: 1 },
        period: { description: 'Loop length in seconds; ω is quantised to multiples of 2π/period so the last frame wraps to the first.', type: 'number', minimum: 1, maximum: 120, default: 20 },
        seed: { description: 'Random seed for the Gaussian draws; same seed, same sea.', type: 'integer', minimum: 0, maximum: 9999, default: 1 },
      },
    },
  },

  async run({ options: o, step, log }) {
    const [n, frames] = [o.size as number, o.frames as number]
    if (n * n * frames > 256 * 256 * 64) throw new Error(`${frames} frames of ${n}² would write ${(n * n * frames * 32 / 2 ** 20).toFixed(0)} MiB: lower size or frames (limit 256² × 64)`)
    const sea = { n, size: o.patch as number, wind: o.wind as number, dir: o.wind_dir * Math.PI / 180, amplitude: o.amplitude as number, seed: o.seed as number }
    const loop = frames > 1
    const { h0, omega, expected } = initial(sea, loop ? o.period : 0)
    const d = await gpu()
    const bufs = [storage(d, h0), storage(d, omega), storage(d, n * n * 32), storage(d, n * n * 32), storage(d, n * n * 16), storage(d, n * n * 16)]
    const [h0b, wb, A, B, db, nb] = bufs
    const disp = new Float32Array(frames * n * n * 4)
    const normal = new Float32Array(frames * n * n * 4)
    let ms = 0
    try {
      for (let f = 0; f < frames; f++) {
        ms += await dispatch(d, SPECTRUM, [n, sea.size, loop ? f * o.period / frames : o.time], [h0b, wb, A], n, n)
        let [src, dst] = [A, B]
        for (const cols of [0, 1]) {
          for (let ns = 1; ns < n; ns *= 2) {
            ms += await dispatch(d, FFT, [n, ns, cols], [src, dst], n / 2, 4 * n)
            ;[src, dst] = [dst, src]
          }
        }
        ms += await dispatch(d, ASSEMBLE, [n, -o.choppy], [src, db, nb], n, n)
        disp.set(new Float32Array(await read(d, db)), f * n * n * 4)
        normal.set(new Float32Array(await read(d, nb)), f * n * n * 4)
        await step((f + 1) / (frames + 1))
      }
    }
    finally {
      bufs.forEach(b => b.destroy())
    }
    let [e, lo, hi, folded] = [0, Infinity, -Infinity, 0]
    for (let i = 0; i < n * n; i++) {
      const h = disp[i * 4 + 1]
      e += h * h
      lo = Math.min(lo, h)
      hi = Math.max(hi, h)
      if (normal[i * 4 + 3] < 0) folded++
    }
    if (!(hi > lo)) throw new Error('the height field is flat: raise the wind or the amplitude')
    // energy vs the spectrum's expectation: a random draw, so it scatters around 1 (less on large patches with many modes)
    const energy = e / (n * n) / expected
    const seam = seamRatio(n, 2, (x, z) => disp[(z * n + x) * 4 + 1])
    const hs = 4 * Math.sqrt(e / (n * n))
    log(`${frames} frame(s) of ${n}² in ${ms.toFixed(1)} ms GPU · Hs ${hs.toFixed(2)} m · energy ${energy.toFixed(3)}× Phillips · seam ${seam.toFixed(2)} · folded ${(folded / n / n * 100).toFixed(1)}%`)
    const enc = (c: number) => Float32Array.from({ length: n * n }, (_, i) => normal[i * 4 + c] * 0.5 + 0.5)
    await step(1)
    return {
      data: {
        spectrum: 'phillips', size: n, patch: sea.size, frames, period: loop ? o.period : 0, time: loop ? 0 : o.time, choppy: o.choppy,
        disp: 'ocean_disp.rgba32f.bin', normal: 'ocean_normal.rgba32f.bin', png: 'ocean_normal.png',
        layout: 'frame-major RGBA32F n×n: disp = (dx, h, dz, 0) metres, normal = (nx, ny, nz, Jacobian), y up, row = z',
        hs: +hs.toFixed(3), range: [+lo.toFixed(3), +hi.toFixed(3)], energy_ratio: +energy.toFixed(4), seam_ratio: +seam.toFixed(3), folded: +(folded / n / n).toFixed(4), gpu_ms: +ms.toFixed(1),
      },
      files: {
        'ocean_disp.rgba32f.bin': new Uint8Array(disp.buffer),
        'ocean_normal.rgba32f.bin': new Uint8Array(normal.buffer),
        'ocean_normal.png': await pngBytes(planes(n, n, enc(0), enc(1), enc(2))),
      },
    }
  },
} satisfies WebModule
