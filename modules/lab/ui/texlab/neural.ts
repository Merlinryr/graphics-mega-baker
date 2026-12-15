import type { Pixels } from '../../../../src/utils/pixels'
import { rng } from '../bluenoise/vnc'

/** Neural texture: a low-res 8-bit latent grid, bilinearly sampled, fed to a ch → 16 → 3 MLP per texel. */
export interface Neural { width: number, height: number, cell: number, ch: number, gw: number, gh: number, latent: Uint8Array, lo: Float32Array, hi: Float32Array, net: Float32Array }

export const HIDDEN = 16
const netSize = (ch: number) => HIDDEN * ch + HIDDEN + 3 * HIDDEN + 3

/** Stored size: latent bytes, per-channel ranges and f32 weights. */
export const neuralBytes = (m: Neural) => m.latent.length + (m.lo.length + m.hi.length + m.net.length) * 4

// texel → 4 latent corners and weights; the same sampling as DECODE
function corners(x: number, y: number, cell: number, gw: number) {
  const u = (x + 0.5) / cell
  const v = (y + 0.5) / cell
  const i = Math.floor(u)
  const j = Math.floor(v)
  const fx = u - i
  const fy = v - j
  const k = j * gw + i
  return [[k, (1 - fx) * (1 - fy)], [k + 1, fx * (1 - fy)], [k + gw, (1 - fx) * fy], [k + gw + 1, fx * fy]] as const
}

// one MLP pass; fills h (post-ReLU) and returns rgb
function forward(net: Float32Array, ch: number, z: Float64Array, h: Float64Array, out: Float64Array) {
  const b1 = HIDDEN * ch
  const w2 = b1 + HIDDEN
  const b2 = w2 + 3 * HIDDEN
  for (let o = 0; o < HIDDEN; o++) {
    let s = net[b1 + o]
    for (let c = 0; c < ch; c++) s += net[o * ch + c] * z[c]
    h[o] = s > 0 ? s : 0
  }
  for (let o = 0; o < 3; o++) {
    let s = net[b2 + o]
    for (let k = 0; k < HIDDEN; k++) s += net[w2 + o * HIDDEN + k] * h[k]
    out[o] = s
  }
}

function adam(p: Float32Array, g: Float32Array, m: Float32Array, v: Float32Array, lr: number, t: number) {
  const c1 = 1 - 0.9 ** t
  const c2 = 1 - 0.999 ** t
  for (let i = 0; i < p.length; i++) {
    if (g[i] === 0 && m[i] === 0) continue // latent cells this batch never touched
    m[i] = 0.9 * m[i] + 0.1 * g[i]
    v[i] = 0.999 * v[i] + 0.001 * g[i] * g[i]
    p[i] -= lr * (m[i] / c1) / (Math.sqrt(v[i] / c2) + 1e-8)
  }
}

/**
 * Fits latent + MLP to the RGB of `px` with Adam, then quantizes the latent to 8 bits and fine-tunes the MLP on it
 * (the last quarter of `steps`), so what is stored is what was trained. Yields progress in [0, 1].
 */
export function* train(px: Pixels, o: { cell: number, ch: number, steps: number, batch: number, seed: number }): Generator<number, Neural> {
  const { width, height } = px
  const { cell, ch, steps, batch } = o
  const gw = Math.ceil(width / cell) + 1
  const gh = Math.ceil(height / cell) + 1
  const r = rng(o.seed)
  const lat = Float32Array.from({ length: gw * gh * ch }, () => (r() - 0.5) * 0.2)
  const net = Float32Array.from({ length: netSize(ch) }, (_, i) => i < HIDDEN * ch ? (r() - 0.5) * 2 / Math.sqrt(ch) : i >= HIDDEN * ch + HIDDEN && i < netSize(ch) - 3 ? (r() - 0.5) * 2 / Math.sqrt(HIDDEN) : 0)
  const [gl, ml, vl] = [0, 0, 0].map(() => new Float32Array(lat.length))
  const [gn, mn, vn] = [0, 0, 0].map(() => new Float32Array(net.length))
  const z = new Float64Array(ch)
  const h = new Float64Array(HIDDEN)
  const y = new Float64Array(3)
  const dh = new Float64Array(HIDDEN)
  const fit = Math.round(steps * 0.75)
  let latent: Uint8Array | undefined
  const lo = new Float32Array(ch)
  const hi = new Float32Array(ch)
  const b1 = HIDDEN * ch
  const w2 = b1 + HIDDEN
  const b2 = w2 + 3 * HIDDEN
  for (let t = 1; t <= steps; t++) {
    if (t === fit + 1) {
      // quantize once; from here the latent is frozen at its 8-bit values
      lo.fill(Infinity)
      hi.fill(-Infinity)
      for (let i = 0; i < lat.length; i++) {
        lo[i % ch] = Math.min(lo[i % ch], lat[i])
        hi[i % ch] = Math.max(hi[i % ch], lat[i])
      }
      latent = new Uint8Array(lat.length)
      for (let i = 0; i < lat.length; i++) {
        const c = i % ch
        const span = hi[c] - lo[c] || 1
        latent[i] = Math.round((lat[i] - lo[c]) / span * 255)
        lat[i] = lo[c] + latent[i] / 255 * span
      }
      mn.fill(0)
      vn.fill(0)
    }
    gn.fill(0)
    if (!latent) gl.fill(0)
    for (let b = 0; b < batch; b++) {
      const x = Math.floor(r() * width)
      const yy = Math.floor(r() * height)
      const cs = corners(x, yy, cell, gw)
      z.fill(0)
      for (const [k, w] of cs) for (let c = 0; c < ch; c++) z[c] += w * lat[k * ch + c]
      forward(net, ch, z, h, y)
      const p = (yy * width + x) * 4
      dh.fill(0)
      for (let c = 0; c < 3; c++) {
        const dy = 2 * (y[c] - px.data[p + c] / 255) / batch
        gn[b2 + c] += dy
        for (let k = 0; k < HIDDEN; k++) {
          gn[w2 + c * HIDDEN + k] += dy * h[k]
          dh[k] += dy * net[w2 + c * HIDDEN + k]
        }
      }
      for (let k = 0; k < HIDDEN; k++) {
        if (h[k] <= 0) continue
        gn[b1 + k] += dh[k]
        for (let c = 0; c < ch; c++) gn[k * ch + c] += dh[k] * z[c]
      }
      if (latent) continue
      for (let c = 0; c < ch; c++) {
        let dz = 0
        for (let k = 0; k < HIDDEN; k++) if (h[k] > 0) dz += dh[k] * net[k * ch + c]
        for (const [k, w] of cs) gl[k * ch + c] += w * dz
      }
    }
    adam(net, gn, mn, vn, t > fit ? 0.002 : 0.01, t > fit ? t - fit : t)
    if (!latent) adam(lat, gl, ml, vl, 0.02, t)
    if (t % 32 === 0) yield t / steps
  }
  return { width, height, cell, ch, gw, gh, latent: latent!, lo, hi, net }
}

/** CPU reference of DECODE, for the GPU/CPU match check. */
export function decodeCpu(m: Neural): Pixels {
  const { width, height, cell, ch, gw } = m
  const data = new Uint8ClampedArray(width * height * 4)
  const z = new Float64Array(ch)
  const h = new Float64Array(HIDDEN)
  const y = new Float64Array(3)
  for (let yy = 0; yy < height; yy++) {
    for (let x = 0; x < width; x++) {
      z.fill(0)
      for (const [k, w] of corners(x, yy, cell, gw)) for (let c = 0; c < ch; c++) z[c] += w * (m.lo[c] + m.latent[k * ch + c] / 255 * (m.hi[c] - m.lo[c] || 1))
      forward(m.net, ch, z, h, y)
      const p = (yy * width + x) * 4
      for (let c = 0; c < 3; c++) data[p + c] = Math.round(Math.min(1, Math.max(0, y[c])) * 255)
      data[p + 3] = 255
    }
  }
  return { data, width, height }
}

/** Decodes a whole neural texture to packed RGBA8, one invocation per texel. Params: width, height, cell, ch, gw. */
export const DECODE = /* wgsl */`
struct P { width: f32, height: f32, cell: f32, ch: f32, gw: f32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> latent: array<u32>;
@group(0) @binding(2) var<storage, read> range: array<f32>; // lo[ch], hi[ch]
@group(0) @binding(3) var<storage, read> net: array<f32>;
@group(0) @binding(4) var<storage, read_write> out: array<u32>;
const H = ${HIDDEN}u;
fn lat(i: u32) -> f32 { return f32((latent[i / 4u] >> ((i % 4u) * 8u)) & 255u); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let w = u32(p.width);
  if (g.x >= w || g.y >= u32(p.height)) { return; }
  let ch = u32(p.ch);
  let gw = u32(p.gw);
  let uv = (vec2f(g.xy) + 0.5) / p.cell;
  let ij = vec2u(floor(uv));
  let f = uv - floor(uv);
  let k = ij.y * gw + ij.x;
  var z: array<f32, 16>;
  for (var c = 0u; c < ch; c++) {
    let span = select(range[ch + c] - range[c], 1.0, range[ch + c] == range[c]);
    let q = (1.0 - f.x) * (1.0 - f.y) * lat(k * ch + c) + f.x * (1.0 - f.y) * lat((k + 1u) * ch + c)
      + (1.0 - f.x) * f.y * lat((k + gw) * ch + c) + f.x * f.y * lat((k + gw + 1u) * ch + c);
    z[c] = range[c] + q / 255.0 * span;
  }
  var h: array<f32, ${HIDDEN}>;
  let b1 = H * ch;
  for (var o = 0u; o < H; o++) {
    var s = net[b1 + o];
    for (var c = 0u; c < ch; c++) { s += net[o * ch + c] * z[c]; }
    h[o] = max(s, 0.0);
  }
  let w2 = b1 + H;
  let b2 = w2 + 3u * H;
  var rgb = vec3f(0.0);
  for (var o = 0u; o < 3u; o++) {
    var s = net[b2 + o];
    for (var j = 0u; j < H; j++) { s += net[w2 + o * H + j] * h[j]; }
    rgb[o] = s;
  }
  let q = vec3u(floor(saturate(rgb) * 255.0 + 0.5));
  out[g.y * w + g.x] = q.x | (q.y << 8u) | (q.z << 16u) | (255u << 24u);
}`
