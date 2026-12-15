import { type Pixels, planes } from '../../../../src/utils/pixels'

export interface Opts { cascades: number, spacing: number, rays: number }
/** One cascade: probe spacing `s`, `n` rays per probe over [a, b), probe `grid`, the next cascade's `up` grid, `count` entries. */
export interface Level { s: number, n: number, a: number, b: number, grid: [number, number], up: [number, number], count: number }

/** Interval start of cascade i: each cascade reaches 4× farther with 4× the rays at 2× the spacing (Sannikov 2023). */
export const reach = (i: number, l0: number) => l0 * (4 ** i - 1) / 3

// base interval in probe spacings; error vs brute force on the V1 scene: 1 → 11.7%, 2 → 6.0%, 4 → 4.2% (the bilinear-fix rays tilt less)
const L0 = 4

/** The cascade stack; `cascades` 0 picks the fewest whose reach covers the image diagonal. */
export function levels(w: number, h: number, o: Opts): Level[] {
  let n = o.cascades
  if (!n) for (n = 1; reach(n, o.spacing * L0) < Math.hypot(w, h); n++);
  return Array.from({ length: n }, (_, i) => {
    const s = o.spacing * 2 ** i
    const grid: [number, number] = [Math.ceil(w / s), Math.ceil(h / s)]
    return { s, n: o.rays * 4 ** i, a: reach(i, o.spacing * L0), b: reach(i + 1, o.spacing * L0), grid, up: [Math.ceil(w / s / 2), Math.ceil(h / s / 2)], count: grid[0] * grid[1] * o.rays * 4 ** i }
  })
}

/** RGBA8 scene → per pixel linear emission × intensity, alpha 1 where solid (alpha ≥ 0.5). Black solids are plain occluders. */
export function sceneOf(p: Pixels, intensity: number) {
  const c = new Float32Array(p.width * p.height * 4)
  for (let i = 0; i < c.length; i += 4) {
    const solid = p.data[i + 3] >= 128 ? 1 : 0
    for (let k = 0; k < 3; k++) c[i + k] = solid * (p.data[i + k] / 255) ** 2.2 * intensity
    c[i + 3] = solid
  }
  return c
}

/** Fixed-step march from (ox, oy) to (ex, ey): rgb of the first solid hit, a = 1 when nothing was hit. */
function march(c: Float32Array, w: number, h: number, ox: number, oy: number, ex: number, ey: number, step = 0.25) {
  const len = Math.hypot(ex - ox, ey - oy)
  const dx = (ex - ox) / (len || 1)
  const dy = (ey - oy) / (len || 1)
  for (let t = 0; t < len; t += step) {
    const x = ox + dx * t
    const y = oy + dy * t
    if (x < 0 || y < 0 || x >= w || y >= h) break
    const k = ((y | 0) * w + (x | 0)) * 4
    if (c[k + 3] > 0.5) return [c[k], c[k + 1], c[k + 2], 0]
  }
  return [0, 0, 0, 1]
}

/** CPU port of the GPU merge (bilinear fix) and final gather, for the oracle tests: mean radiance per pixel, stride 4. */
export function cascadesCpu(c: Float32Array, w: number, h: number, o: Opts) {
  const L = levels(w, h, o)
  let upper: Float32Array | undefined
  for (let li = L.length - 1; li >= 0; li--) {
    const { s, n, a, b, grid: [gw], up: [uw, uh], count } = L[li]
    const out = new Float32Array(count * 4)
    for (let e = 0; e < count; e++) {
      const k = e % n
      const pr = (e / n) | 0
      const px = ((pr % gw) + 0.5) * s
      const py = (((pr / gw) | 0) + 0.5) * s
      const gx = px / (2 * s) - 0.5
      const gy = py / (2 * s) - 0.5
      const x0 = Math.floor(gx)
      const y0 = Math.floor(gy)
      for (let j = 0; j < 4; j++) {
        const child = 4 * k + j
        const ang = (child + 0.5) * 2 * Math.PI / (4 * n)
        const dx = Math.cos(ang)
        const dy = Math.sin(ang)
        for (let q = 0; q < 4; q++) {
          const ox = q & 1
          const oy = q >> 1
          const qx = Math.min(uw - 1, Math.max(0, x0 + ox))
          const qy = Math.min(uh - 1, Math.max(0, y0 + oy))
          const wt = (ox ? gx - x0 : 1 - gx + x0) * (oy ? gy - y0 : 1 - gy + y0)
          const r = march(c, w, h, px + dx * a, py + dy * a, (qx + 0.5) * 2 * s + dx * b, (qy + 0.5) * 2 * s + dy * b)
          const ui = ((qy * uw + qx) * 4 * n + child) * 4
          for (let ch = 0; ch < 3; ch++) out[e * 4 + ch] += wt * (r[ch] + r[3] * (upper ? upper[ui + ch] : 0)) / 4
        }
      }
    }
    upper = out
  }
  const { s, n, grid: [gw, gh] } = L[0]
  const rgb = new Float32Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = (x + 0.5) / s - 0.5
      const gy = (y + 0.5) / s - 0.5
      const x0 = Math.floor(gx)
      const y0 = Math.floor(gy)
      for (let q = 0; q < 4; q++) {
        const ox = q & 1
        const oy = q >> 1
        const cell = Math.min(gh - 1, Math.max(0, y0 + oy)) * gw + Math.min(gw - 1, Math.max(0, x0 + ox))
        const wt = (ox ? gx - x0 : 1 - gx + x0) * (oy ? gy - y0 : 1 - gy + y0)
        for (let k = 0; k < n; k++) for (let ch = 0; ch < 3; ch++) rgb[(y * w + x) * 4 + ch] += wt * upper![(cell * n + k) * 4 + ch] / n
      }
      rgb[(y * w + x) * 4 + 3] = 1
    }
  }
  return rgb
}

/** Brute force: mean radiance at pixel (x, y) over `rays` uniform directions marched to the image edge. */
export function reference(c: Float32Array, w: number, h: number, x: number, y: number, rays: number, step = 0.25) {
  const far = Math.hypot(w, h)
  const sum = [0, 0, 0]
  for (let i = 0; i < rays; i++) {
    const ang = (i + 0.5) * 2 * Math.PI / rays
    const r = march(c, w, h, x + 0.5, y + 0.5, x + 0.5 + Math.cos(ang) * far, y + 0.5 + Math.sin(ang) * far, step)
    for (let k = 0; k < 3; k++) sum[k] += r[k] / rays
  }
  return sum
}

/** Mean |cascades − brute force| ÷ mean brute force (luma), over `samples` empty pixels spread over the image. */
export function referenceError(c: Float32Array, w: number, h: number, rgb: Float32Array, samples = 16, rays = 256, step = 0.5) {
  const luma = (v: ArrayLike<number>, i = 0) => 0.2126 * v[i] + 0.7152 * v[i + 1] + 0.0722 * v[i + 2]
  let err = 0
  let sum = 0
  const stride = Math.max(1, Math.floor(w * h / samples))
  for (let i = stride >> 1; i < w * h; i += stride) {
    if (c[i * 4 + 3] > 0.5) continue
    const r = luma(reference(c, w, h, i % w, (i / w) | 0, rays, step))
    err += Math.abs(luma(rgb, i * 4) - r)
    sum += r
  }
  return sum ? err / sum : 0
}

/** Radiance .hdr (RGBE, flat scanlines): loads with three.js RGBELoader, Babylon, stb_image. */
export function rgbe(w: number, h: number, rgb: Float32Array) {
  const head = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`)
  const out = new Uint8Array(head.length + w * h * 4)
  out.set(head)
  for (let i = 0; i < w * h; i++) {
    const m = Math.max(rgb[i * 4], rgb[i * 4 + 1], rgb[i * 4 + 2])
    if (m < 1e-30) continue
    // the max channel lands in [128, 256), so a flat scanline never starts like an RLE marker (2, 2, <128)
    const e = Math.floor(Math.log2(m)) + 1
    const k = 256 / 2 ** e
    out.set([0, 1, 2].map(c => Math.min(255, Math.floor(rgb[i * 4 + c] * k))).concat(e + 128), head.length + i * 4)
  }
  return out
}

/** Reinhard + gamma 2.2 at `exposure`, for previews. */
export function tonemap(w: number, h: number, rgb: Float32Array, exposure = 1) {
  const ch = [0, 1, 2].map(c => Float32Array.from({ length: w * h }, (_, i) => {
    const v = rgb[i * 4 + c] * exposure
    return (v / (1 + v)) ** (1 / 2.2)
  }))
  return planes(w, h, ...ch)
}
