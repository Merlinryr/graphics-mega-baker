// DDGI (Majercik et al. 2019) in the RTXGI layout: the CPU half of the bake (ray directions, probe blending, border copy,
// relocation, classification) and a CPU twin of the volume sampling that `trace.ts` (WGSL) and `tsl.ts` (TSL) mirror.
import { type Sky, skyRadiance } from '../../../../src/utils/sh'

/** Interior texels per side of a probe's irradiance and depth tiles; each tile adds a 1-texel border. */
export const IRR = 6
export const DEP = 14
const DEPTH_EXPONENT = 50 // RTXGI probeDistanceExponent
const BACKFACE_RATIO = 0.25 // RTXGI probeBackfaceThreshold
export const MISS = 1e27

/** Probe (x, y, z) has index x + nx (y + ny z); its tile sits at column index mod nx·ny, row index div nx·ny. */
export interface Layout { counts: number[], origin: number[], spacing: number[], maxDistance: number, normalBias: number, viewBias: number }
/** irradiance: RGBA f32 per texel (E/π); depth: RG f32 (mean, mean² of distance / maxDistance); probes: RGBA f32 (offset xyz, 1 active / 0 inactive). */
export interface Volume { layout: Layout, irradiance: Float32Array, depth: Float32Array, probes: Float32Array }

/** Probes at cell centres over [lo, hi], `density` along the longest axis; biases as the paper's (n·0.2 + v·0.8)·0.75·0.3·min spacing. */
export function grid(lo: number[], hi: number[], density: number): Layout {
  const ext = hi.map((h, k) => h - lo[k])
  const s0 = Math.max(...ext) / density
  const counts = ext.map(e => Math.max(1, Math.round(e / s0)))
  const spacing = ext.map((e, k) => e / counts[k] || s0)
  const m = Math.min(...spacing)
  return { counts, origin: lo.map((l, k) => l + spacing[k] / 2), spacing, maxDistance: 1.5 * Math.hypot(...spacing), normalBias: 0.045 * m, viewBias: 0.18 * m }
}

export const probeCount = (l: Layout) => l.counts[0] * l.counts[1] * l.counts[2]
export const atlasSize = (l: Layout, n: number) => [l.counts[0] * l.counts[1] * (n + 2), l.counts[2] * (n + 2)]
/** Dark atlases, every probe active and unmoved. */
export function emptyVolume(layout: Layout): Volume {
  const [iw, ih] = atlasSize(layout, IRR)
  const [dw, dh] = atlasSize(layout, DEP)
  const probes = new Float32Array(probeCount(layout) * 4)
  for (let i = 3; i < probes.length; i += 4) probes[i] = 1
  return { layout, irradiance: new Float32Array(iw * ih * 4), depth: new Float32Array(dw * dh * 2).fill(1), probes }
}
export function probePosition(l: Layout, i: number, out = [0, 0, 0]) {
  const [nx, ny] = l.counts
  const c = [i % nx, Math.floor(i / nx) % ny, Math.floor(i / (nx * ny))]
  for (let k = 0; k < 3; k++) out[k] = l.origin[k] + c[k] * l.spacing[k]
  return out
}

/** Octahedral map with +Y at the centre of the square and −Y at its corners: unit direction → [−1, 1]². */
export function octEncode(d: ArrayLike<number>, out = [0, 0]) {
  const l1 = Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2])
  const u = d[0] / l1
  const v = d[2] / l1
  if (d[1] >= 0) { out[0] = u; out[1] = v }
  else { out[0] = (1 - Math.abs(v)) * (u >= 0 ? 1 : -1); out[1] = (1 - Math.abs(u)) * (v >= 0 ? 1 : -1) }
  return out
}
export function octDecode(u: number, v: number, out = [0, 0, 0]) {
  const y = 1 - Math.abs(u) - Math.abs(v)
  const x = y < 0 ? (1 - Math.abs(v)) * (u >= 0 ? 1 : -1) : u
  const z = y < 0 ? (1 - Math.abs(u)) * (v >= 0 ? 1 : -1) : v
  const len = Math.hypot(x, y, z)
  out[0] = x / len; out[1] = y / len; out[2] = z / len
  return out
}

/** Directions of the n×n interior texels of a tile, row-major (3 f32 each). */
export function texelDirs(n: number) {
  const out = new Float32Array(n * n * 3)
  const d = [0, 0, 0]
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) out.set(octDecode(((i + 0.5) / n) * 2 - 1, ((j + 0.5) / n) * 2 - 1, d), (j * n + i) * 3)
  return out
}

/** The interior texel a border texel (i or j in {−1, n}) copies: the octahedral wrap, mirrored across each edge it leaves. */
export function borderSource(i: number, j: number, n: number) {
  if (i < 0 || i >= n) { i = i < 0 ? 0 : n - 1; j = n - 1 - j }
  if (j < 0 || j >= n) { j = j < 0 ? 0 : n - 1; i = n - 1 - i }
  return [i, j]
}

/** Spherical Fibonacci directions (xyz, 0), turned by a uniform random rotation (Shoemake) when `rnd` is given. */
export function rayDirs(count: number, rnd?: () => number) {
  let [qx, qy, qz, qw] = [0, 0, 0, 1]
  if (rnd) {
    const [u1, u2, u3] = [rnd(), rnd(), rnd()]
    const [a, b] = [Math.sqrt(1 - u1), Math.sqrt(u1)];
    [qx, qy, qz, qw] = [a * Math.sin(2 * Math.PI * u2), a * Math.cos(2 * Math.PI * u2), b * Math.sin(2 * Math.PI * u3), b * Math.cos(2 * Math.PI * u3)]
  }
  const out = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * i + 1) / count
    const r = Math.sqrt(1 - y * y)
    const phi = i * Math.PI * (3 - Math.sqrt(5))
    const [x, z] = [r * Math.cos(phi), r * Math.sin(phi)]
    // v + 2w (q × v) + 2 q × (q × v)
    const [tx, ty, tz] = [2 * (qy * z - qz * y), 2 * (qz * x - qx * z), 2 * (qx * y - qy * x)]
    out[i * 4] = x + qw * tx + (qy * tz - qz * ty)
    out[i * 4 + 1] = y + qw * ty + (qz * tx - qx * tz)
    out[i * 4 + 2] = z + qw * tz + (qx * ty - qy * tx)
  }
  return out
}

/** Per pass, texel × ray weights: cosine for irradiance, cosine^50 for depth (same rays for every probe). */
export function weights(dirs: Float32Array) {
  const R = dirs.length / 4
  const make = (n: number, power: number) => {
    const t = texelDirs(n)
    const w = new Float32Array(n * n * R)
    for (let k = 0; k < n * n; k++) {
      for (let r = 0; r < R; r++) {
        const c = Math.max(0, t[k * 3] * dirs[r * 4] + t[k * 3 + 1] * dirs[r * 4 + 1] + t[k * 3 + 2] * dirs[r * 4 + 2])
        w[k * R + r] = power === 1 ? c : c ** power
      }
    }
    return w
  }
  return { R, irr: make(IRR, 1), dep: make(DEP, DEPTH_EXPONENT) }
}

function copyBorders(atlas: Float32Array, ch: number, width: number, ox: number, oy: number, n: number) {
  for (let j = -1; j <= n; j++) {
    for (let i = -1; i <= n; i++) {
      if (i >= 0 && i < n && j >= 0 && j < n) continue
      const [si, sj] = borderSource(i, j, n)
      const to = ((oy + 1 + j) * width + ox + 1 + i) * ch
      const from = ((oy + 1 + sj) * width + ox + 1 + si) * ch
      for (let c = 0; c < ch; c++) atlas[to + c] = atlas[from + c]
    }
  }
}

/**
 * Blends one pass of rays into the volume: irradiance from this pass (it already carries the previous bounces), depth
 * moments accumulated over every pass so far in `acc` (3 f32 per depth texel). Rays: (radiance rgb, distance) per probe and
 * ray, probe-major; a backface hit stores −0.2·t and is left out of irradiance, a miss stores MISS. A generator, to slice it.
 */
export function* blend(vol: Volume, rays: Float32Array, w: ReturnType<typeof weights>, acc: Float32Array): Generator<void, void> {
  const { layout: l, irradiance, depth } = vol
  const { R } = w
  const W = l.counts[0] * l.counts[1]
  const [iw] = atlasSize(l, IRR)
  const [dw] = atlasSize(l, DEP)
  const dist = new Float32Array(R)
  for (let p = 0; p < probeCount(l); p++) {
    const base = p * R * 4
    for (let r = 0; r < R; r++) dist[r] = Math.min(1, Math.abs(rays[base + r * 4 + 3]) / l.maxDistance)
    const [col, row] = [p % W, Math.floor(p / W)]
    for (let k = 0; k < IRR * IRR; k++) {
      let [sr, sg, sb, sw] = [0, 0, 0, 0]
      for (let r = 0; r < R; r++) {
        const c = w.irr[k * R + r]
        if (c === 0 || rays[base + r * 4 + 3] < 0) continue
        sr += c * rays[base + r * 4]; sg += c * rays[base + r * 4 + 1]; sb += c * rays[base + r * 4 + 2]; sw += c
      }
      const at = ((row * (IRR + 2) + 1 + Math.floor(k / IRR)) * iw + col * (IRR + 2) + 1 + (k % IRR)) * 4
      const s = sw > 0 ? 1 / sw : 0
      irradiance[at] = sr * s; irradiance[at + 1] = sg * s; irradiance[at + 2] = sb * s; irradiance[at + 3] = 1
    }
    copyBorders(irradiance, 4, iw, col * (IRR + 2), row * (IRR + 2), IRR)
    for (let k = 0; k < DEP * DEP; k++) {
      const a = (p * DEP * DEP + k) * 3
      for (let r = 0; r < R; r++) {
        const c = w.dep[k * R + r]
        acc[a] += c * dist[r]; acc[a + 1] += c * dist[r] * dist[r]; acc[a + 2] += c
      }
      const at = ((row * (DEP + 2) + 1 + Math.floor(k / DEP)) * dw + col * (DEP + 2) + 1 + (k % DEP)) * 2
      depth[at] = acc[a + 2] > 0 ? acc[a] / acc[a + 2] : 1
      depth[at + 1] = acc[a + 2] > 0 ? acc[a + 1] / acc[a + 2] : 1
    }
    copyBorders(depth, 2, dw, col * (DEP + 2), row * (DEP + 2), DEP)
    if (p % 64 === 63) yield
  }
}

/** Per probe: backface count, closest backface / closest and farthest frontface (distance, ray). */
function hits(rays: Float32Array, R: number, p: number) {
  const h = { back: 0, cb: Infinity, cbi: -1, cf: Infinity, cfi: -1, ff: 0, ffi: -1 }
  for (let r = 0; r < R; r++) {
    const t = rays[(p * R + r) * 4 + 3]
    if (t < 0) {
      h.back++
      if (-t * 5 < h.cb) { h.cb = -t * 5; h.cbi = r }
    }
    else {
      if (t < h.cf) { h.cf = t; h.cfi = r }
      if (t > h.ff) { h.ff = t; h.ffi = r }
    }
  }
  return h
}

/** RTXGI probe relocation, one iteration: out of geometry toward the closest backface, off nearby frontfaces, else back home. */
export function relocate(vol: Volume, rays: Float32Array, dirs: Float32Array) {
  const { layout: l, probes } = vol
  const R = dirs.length / 4
  const minFront = 0.25 * Math.min(...l.spacing)
  const off = [0, 0, 0]
  const dir = (r: number) => [dirs[r * 4], dirs[r * 4 + 1], dirs[r * 4 + 2]]
  for (let p = 0; p < probeCount(l); p++) {
    for (let k = 0; k < 3; k++) off[k] = probes[p * 4 + k]
    const h = hits(rays, R, p)
    if (h.cbi >= 0 && h.back / R > BACKFACE_RATIO) {
      dir(h.cbi).forEach((d, k) => (off[k] += d * (h.cb + minFront * 0.5)))
    }
    else if (h.cf < minFront) {
      const [c, f] = [dir(h.cfi), dir(h.ffi)]
      // shortcut: RTXGI steps min(farthest, 1 world unit); minFront keeps the step scale-free
      if (h.ffi >= 0 && c[0] * f[0] + c[1] * f[1] + c[2] * f[2] <= 0) f.forEach((d, k) => (off[k] += d * Math.min(h.ff, minFront)))
    }
    else {
      const len = Math.hypot(...off)
      const back = Math.min(h.cf - minFront, len)
      if (len > 0) for (let k = 0; k < 3; k++) off[k] -= (off[k] / len) * back
    }
    // inside the ellipsoid of radius 0.45 spacing, so a probe never leaves its cell
    if (off.reduce((s, o, k) => s + (o / l.spacing[k]) ** 2, 0) < 0.2025) for (let k = 0; k < 3; k++) probes[p * 4 + k] = off[k]
  }
}

/** RTXGI classification: inactive inside geometry (backfaces) or when no frontface lies within one spacing on every axis. */
export function classify(vol: Volume, rays: Float32Array, dirs: Float32Array) {
  const { layout: l, probes } = vol
  const R = dirs.length / 4
  let active = 0
  for (let p = 0; p < probeCount(l); p++) {
    let on = false
    if (hits(rays, R, p).back / R <= BACKFACE_RATIO) {
      for (let r = 0; r < R && !on; r++) {
        const t = rays[(p * R + r) * 4 + 3]
        on = t >= 0 && t < MISS && Math.abs(dirs[r * 4] * t) <= l.spacing[0] && Math.abs(dirs[r * 4 + 1] * t) <= l.spacing[1] && Math.abs(dirs[r * 4 + 2] * t) <= l.spacing[2]
      }
    }
    probes[p * 4 + 3] = on ? 1 : 0
    if (on) active++
  }
  return active
}

/** Bilinear read of probe `p`'s tile (interior `n`, `ch` channels) at direction `d`, through the border. */
function tileLookup(atlas: Float32Array, l: Layout, n: number, ch: number, p: number, d: ArrayLike<number>, out: number[]) {
  const W = l.counts[0] * l.counts[1]
  const [width] = atlasSize(l, n)
  const [u, v] = octEncode(d)
  const fx = (p % W) * (n + 2) + 1 + (u * 0.5 + 0.5) * n - 0.5
  const fy = Math.floor(p / W) * (n + 2) + 1 + (v * 0.5 + 0.5) * n - 0.5
  const [x0, y0] = [Math.floor(fx), Math.floor(fy)]
  const [tx, ty] = [fx - x0, fy - y0]
  for (let c = 0; c < ch; c++) {
    const at = (x: number, y: number) => atlas[(y * width + x) * ch + c]
    out[c] = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty
  }
  return out
}

/**
 * E/π at `p` with normal `n`, seen from direction `v` (toward the viewer): RTXGI's DDGIGetVolumeIrradiance — 8 probes,
 * trilinear × smooth backface × Chebyshev visibility (crushed under 0.2). The reference `trace.ts` and `tsl.ts` follow.
 */
export function sampleVolume(vol: Volume, p: number[], n: number[], v: number[], visibility = true) {
  const { layout: l, probes } = vol
  const pb = p.map((x, k) => x + n[k] * l.normalBias + v[k] * l.viewBias)
  const base = pb.map((x, k) => Math.min(l.counts[k] - 1, Math.max(0, Math.floor((x - l.origin[k]) / l.spacing[k]))))
  const alpha = pb.map((x, k) => Math.min(1, Math.max(0, (x - (l.origin[k] + base[k] * l.spacing[k])) / l.spacing[k])))
  const sum = [0, 0, 0]
  let total = 0
  const [m, e] = [[0, 0], [0, 0, 0, 0]]
  for (let i = 0; i < 8; i++) {
    const o = [i & 1, (i >> 1) & 1, (i >> 2) & 1]
    const c = o.map((b, k) => Math.min(l.counts[k] - 1, base[k] + b))
    const idx = c[0] + l.counts[0] * (c[1] + l.counts[1] * c[2])
    if (probes[idx * 4 + 3] < 0.5) continue
    const pp = c.map((ci, k) => l.origin[k] + ci * l.spacing[k] + probes[idx * 4 + k])
    const to = pp.map((x, k) => x - p[k])
    const tl = Math.hypot(...to) || 1
    let w = ((to[0] * n[0] + to[1] * n[1] + to[2] * n[2]) / tl + 1) / 2
    w = w * w + 0.2
    if (visibility) {
      const bp = pb.map((x, k) => x - pp[k])
      const d = (Math.hypot(...bp) || 1e-9)
      tileLookup(vol.depth, l, DEP, 2, idx, bp.map(x => x / d), m)
      const dn = d / l.maxDistance
      const variance = Math.abs(m[0] * m[0] - m[1])
      const cheb = dn > m[0] ? Math.max(0, (variance / (variance + (dn - m[0]) ** 2)) ** 3) : 1
      w *= Math.max(0.05, cheb)
    }
    w = Math.max(1e-6, w)
    if (w < 0.2) w *= (w * w) / 0.04
    w *= o.reduce((s, b, k) => s * (b ? alpha[k] : 1 - alpha[k]), 1)
    tileLookup(vol.irradiance, l, IRR, 4, idx, n, e)
    for (let k = 0; k < 3; k++) sum[k] += w * e[k]
    total += w
  }
  return total > 0 ? sum.map(s => s / total) : sum
}

/** The sky oracle: E/π facing `n` under the open sky (no geometry), by quadrature of `skyRadiance` over the sphere. */
export function skyReference(sky: Sky, n: number[], steps = 256) {
  const out = [0, 0, 0]
  for (let i = 0; i < steps; i++) {
    const y = 1 - (2 * (i + 0.5)) / steps
    const r = Math.sqrt(1 - y * y)
    for (let j = 0; j < 2 * steps; j++) {
      const phi = (2 * Math.PI * (j + 0.5)) / (2 * steps)
      const d = [r * Math.cos(phi), y, r * Math.sin(phi)]
      const c = Math.max(0, d[0] * n[0] + d[1] * n[1] + d[2] * n[2])
      if (!c) continue
      const L = skyRadiance(sky, d)
      for (let k = 0; k < 3; k++) out[k] += (L[k] * c * 4 * Math.PI) / (steps * 2 * steps)
    }
  }
  return out.map(x => x / Math.PI)
}
