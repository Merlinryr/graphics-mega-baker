// Heitz & Neyret 2018, "High-Performance By-Example Noise using a Histogram-Preserving Blending Operator": Gaussianise the input
// per channel (T), keep the inverse histogram as a LUT, blend three random patches of T with variance-preserving weights, look up.
// Optional PCA colour space (the paper's §1.5; Burley 2019 keeps it as the practical default) decorrelates channels first.
import { rng } from '../bluenoise/vnc'
import type { Pixels } from '../../../../src/utils/pixels'

export const MU = 0.5
export const SIGMA = 1 / 6

/** Standard normal CDF (Abramowitz & Stegun 7.1.26, |error| < 1.5e-7). */
export function cdf(x: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2)
  const e = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x / 2)
  return 0.5 * (1 + Math.sign(x) * e)
}

/** Inverse standard normal CDF (Acklam, relative error < 1.2e-9). */
export function invCdf(p: number) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239]
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572]
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
  const tail = (q: number) => (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p)))
  if (p > 1 - 0.02425) return -tail(Math.sqrt(-2 * Math.log(1 - p)))
  const q = p - 0.5
  const r = q * q
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
}

/** Eigenvectors (rows) of a symmetric 3×3 matrix, cyclic Jacobi. */
function eigenvectors(m: number[]) {
  const a = [...m]
  const v = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  for (let sweep = 0; sweep < 32; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p * 3 + q]) < 1e-12) continue
      const th = 0.5 * Math.atan2(2 * a[p * 3 + q], a[q * 3 + q] - a[p * 3 + p])
      const [c, s] = [Math.cos(th), Math.sin(th)]
      for (let k = 0; k < 3; k++) { // A ← Jᵀ A J, V ← V J
        const [x, y] = [a[k * 3 + p], a[k * 3 + q]]
        a[k * 3 + p] = c * x - s * y
        a[k * 3 + q] = s * x + c * y
      }
      for (let k = 0; k < 3; k++) {
        const [x, y] = [a[p * 3 + k], a[q * 3 + k]]
        a[p * 3 + k] = c * x - s * y
        a[q * 3 + k] = s * x + c * y
      }
      for (let k = 0; k < 3; k++) {
        const [x, y] = [v[k * 3 + p], v[k * 3 + q]]
        v[k * 3 + p] = c * x - s * y
        v[k * 3 + q] = s * x + c * y
      }
    }
  }
  return [0, 1, 2].flatMap(j => [v[j], v[3 + j], v[6 + j]])
}

/** A baked by-example noise input: T (3 interleaved Gaussian channels), the inverse-histogram LUT, and the colour space. */
export interface Gauss { width: number, height: number, t: Float32Array, lut: Float32Array, lutWidth: number, basis: number[], min: number[], extent: number[] }

/** T and the LUT from an RGB image; `decorrelate` runs it in the PCA basis of the colours, rescaled to [0, 1]. */
export function gaussianize(p: Pixels, lutWidth = 256, decorrelate = false): Gauss {
  const n = p.width * p.height
  const rgb = Float32Array.from({ length: n * 3 }, (_, i) => p.data[(i / 3 | 0) * 4 + i % 3] / 255)
  let basis = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  if (decorrelate) {
    const mean = [0, 1, 2].map(c => rgb.reduce((s, v, i) => i % 3 === c ? s + v : s, 0) / n)
    const cov = Array.from({ length: 9 }, () => 0)
    for (let i = 0; i < n; i++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cov[r * 3 + c] += (rgb[i * 3 + r] - mean[r]) * (rgb[i * 3 + c] - mean[c]) / n
    basis = eigenvectors(cov)
  }
  const proj = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) proj[i * 3 + a] = basis[a * 3] * rgb[i * 3] + basis[a * 3 + 1] * rgb[i * 3 + 1] + basis[a * 3 + 2] * rgb[i * 3 + 2]
  const min = [0, 1, 2].map(c => proj.reduce((m, v, i) => i % 3 === c ? Math.min(m, v) : m, Infinity))
  const extent = [0, 1, 2].map(c => Math.max(1e-6, proj.reduce((m, v, i) => i % 3 === c ? Math.max(m, v) : m, -Infinity) - min[c]))
  const t = new Float32Array(n * 3)
  const lut = new Float32Array(lutWidth * 3)
  const order = new Uint32Array(n)
  const value = new Float32Array(n)
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < n; i++) value[i] = (proj[i * 3 + c] - min[c]) / extent[c]
    order.forEach((_, i) => { order[i] = i })
    order.sort((a, b) => value[a] - value[b])
    // ties share their mean rank, so T stays a function of the value (no scan-order gradient inside a flat colour)
    for (let s = 0; s < n;) {
      let e = s
      while (e + 1 < n && value[order[e + 1]] === value[order[s]]) e++
      const g = MU + SIGMA * invCdf(((s + e) / 2 + 0.5) / n)
      for (let k = s; k <= e; k++) t[order[k] * 3 + c] = g
      s = e + 1
    }
    for (let i = 0; i < lutWidth; i++) lut[i * 3 + c] = value[order[Math.min(n - 1, Math.floor(cdf(((i + 0.5) / lutWidth - MU) / SIGMA) * n))]]
  }
  return { width: p.width, height: p.height, t, lut, lutWidth, basis, min, extent }
}

/** From the baked PNGs (T, LUT as RGB8) and the report's colour space. */
export function fromPixels(t: Pixels, lut: Pixels, space: Pick<Gauss, 'basis' | 'min' | 'extent'>): Gauss {
  const rgb = (p: Pixels) => Float32Array.from({ length: p.width * p.height * 3 }, (_, i) => p.data[(i / 3 | 0) * 4 + i % 3] / 255)
  return { width: t.width, height: t.height, t: rgb(t), lut: rgb(lut), lutWidth: lut.width, basis: space.basis, min: space.min, extent: space.extent }
}

/** Channel c of the inverse histogram at Gaussian value x (linear, like a filtered LUT texture), back in projected colour units. */
export function lookup(g: Gauss, c: number, x: number) {
  const q = Math.min(1, Math.max(0, x)) * g.lutWidth - 0.5
  const a = Math.max(0, Math.floor(q))
  const b = Math.min(g.lutWidth - 1, a + 1)
  const f = Math.min(1, Math.max(0, q - a))
  return (g.lut[a * 3 + c] * (1 - f) + g.lut[b * 3 + c] * f) * g.extent[c] + g.min[c]
}

/** Integer hash of a lattice vertex → patch offset in [0, 1)². */
function offset(x: number, y: number, out: number[]) {
  let h = Math.imul(x, 0x27D4EB2D) ^ Math.imul(y, 0x165667B1)
  h = Math.imul(h ^ (h >>> 15), 0x85EBCA6B)
  h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35)
  out[0] = (h >>> 0) / 4294967296
  out[1] = (Math.imul(h ^ (h >>> 16), 0x9E3779B9) >>> 0) / 4294967296
}

/**
 * Stochastic tiling (the paper's Algorithm, CPU): `repeat` input tiles across a w×h output. Triangle grid of patches ~1/(2√3) of the
 * input; three random patches of T blended with variance-preserving weights, then the LUT and the inverse colour space.
 */
export function tile(g: Gauss, w: number, h: number, repeat: number): Pixels {
  const out = new Uint8ClampedArray(w * h * 4)
  const tri = [0, 0, 0, 0, 0, 0] // vertex offsets from the cell's base corner
  const wt = [0, 0, 0]
  const o = [0, 0]
  const G = [0, 0, 0]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w * repeat
      const v = (y + 0.5) / h * repeat
      const sx = (u - 0.57735027 * v) * 3.4641016
      const sy = 1.15470054 * v * 3.4641016
      const bx = Math.floor(sx)
      const by = Math.floor(sy)
      const fx = sx - bx
      const fy = sy - by
      const z = 1 - fx - fy
      const up = z > 0 // which half of the skewed cell: its vertices and barycentric weights
      tri[0] = tri[1] = up ? 0 : 1
      tri[2] = up ? 0 : 1
      tri[3] = up ? 1 : 0
      tri[4] = up ? 1 : 0
      tri[5] = up ? 0 : 1
      wt[0] = up ? z : -z
      wt[1] = up ? fy : 1 - fy
      wt[2] = up ? fx : 1 - fx
      G[0] = G[1] = G[2] = 0
      for (let k = 0; k < 3; k++) {
        offset(bx + tri[2 * k], by + tri[2 * k + 1], o)
        const tx = Math.floor((((u + o[0]) % 1) + 1) % 1 * g.width)
        const ty = Math.floor((((v + o[1]) % 1) + 1) % 1 * g.height)
        for (let c = 0; c < 3; c++) G[c] += wt[k] * g.t[(ty * g.width + tx) * 3 + c]
      }
      const norm = Math.hypot(wt[0], wt[1], wt[2])
      const i = (y * w + x) * 4
      for (let c = 0; c < 3; c++) G[c] = lookup(g, c, (G[c] - MU) / norm + MU)
      for (let c = 0; c < 3; c++) out[i + c] = Math.round((g.basis[c] * G[0] + g.basis[3 + c] * G[1] + g.basis[6 + c] * G[2]) * 255)
      out[i + 3] = 255
    }
  }
  return { data: out, width: w, height: h }
}

/** The input repeated `repeat` times across a w×h output (nearest), the naive baseline. */
export function repeatTile(p: Pixels, w: number, h: number, repeat: number): Pixels {
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (Math.floor((y + 0.5) / h * repeat * p.height) % p.height * p.width + Math.floor((x + 0.5) / w * repeat * p.width) % p.width) * 4
      for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = p.data[s + c]
    }
  }
  return { data: out, width: w, height: h }
}

/** A stand-in input: coloured pebbles on a grainy ground, with features the eye catches repeating. */
export function demo(size = 192, seed = 3): Pixels {
  const r = rng(seed)
  const data = new Uint8ClampedArray(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    const n = r() * 30
    data[i * 4] = 96 + n
    data[i * 4 + 1] = 80 + n
    data[i * 4 + 2] = 60 + n
    data[i * 4 + 3] = 255
  }
  for (let k = 0; k < 28; k++) {
    const [cx, cy, rad] = [r() * size, r() * size, 6 + r() * 16]
    const col = [120 + r() * 120, 90 + r() * 100, 60 + r() * 90]
    for (let y = Math.floor(cy - rad); y <= cy + rad; y++) {
      for (let x = Math.floor(cx - rad); x <= cx + rad; x++) {
        const d = Math.hypot(x - cx, y - cy) / rad
        if (d > 1) continue
        const i = (((y + size) % size) * size + (x + size) % size) * 4
        for (let c = 0; c < 3; c++) data[i + c] = col[c] * (1 - 0.35 * d * d)
      }
    }
  }
  return { data, width: size, height: size }
}
