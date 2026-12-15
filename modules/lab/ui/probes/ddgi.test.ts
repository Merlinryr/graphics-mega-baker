import { describe, expect, it } from 'vitest'
import { hitTri } from '../../../../src/utils/bvh'
import { skyRadiance } from '../../../../src/utils/sh'
import { atlasSize, blend, borderSource, classify, DEP, emptyVolume, grid, IRR, type Layout, MISS, octDecode, octEncode, probeCount, probePosition, rayDirs, relocate, sampleVolume, skyReference, texelDirs, type Volume, weights } from './ddgi'
import { rng } from '../bluenoise/vnc'
import { demoDocument, gather } from './scene'

const sky = { zenith: [0.35, 0.55, 1], horizon: [0.9, 0.85, 0.8], ground: [0.15, 0.135, 0.12], sunDir: [0, 1, 0], sun: [0, 0, 0] }
const angle = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))

/** Box slab triangles (outward), as the bake gathers them. */
function slab(lo: number[], hi: number[]) {
  const out: number[] = []
  for (let a = 0; a < 3; a++) {
    for (const s of [-1, 1]) {
      const [b, c] = [(a + 1) % 3, (a + 2) % 3]
      const q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, w]) => { const p = [0, 0, 0]; p[a] = s > 0 ? hi[a] : lo[a]; p[b] = u ? hi[b] : lo[b]; p[c] = w ? hi[c] : lo[c]; return p })
      for (const i of s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) out.push(...q[i])
    }
  }
  return out
}

/** CPU stand-in for the GPU ray pass: rays as `blend` reads them, radiance from `shade(hit normal, direction)` or `miss(d)`. */
function trace(vol: Volume, tris: Float32Array, dirs: Float32Array, miss: (d: number[]) => number[], shade: (n: number[]) => number[]) {
  const R = dirs.length / 4
  const rays = new Float32Array(probeCount(vol.layout) * R * 4)
  for (let p = 0; p < probeCount(vol.layout); p++) {
    const o = probePosition(vol.layout, p).map((x, k) => x + vol.probes[p * 4 + k])
    for (let r = 0; r < R; r++) {
      const d = [dirs[r * 4], dirs[r * 4 + 1], dirs[r * 4 + 2]]
      let best = Infinity
      let tri = -1
      for (let i = 0; i < tris.length / 9; i++) {
        const t = hitTri(tris, i, o, d)
        if (t < best) { best = t; tri = i }
      }
      const at = (p * R + r) * 4
      if (tri < 0) { rays.set([...miss(d), MISS], at); continue }
      const v = (k: number) => [0, 1, 2].map(c => tris[tri * 9 + k * 3 + c])
      const [a, b, c] = [v(0), v(1), v(2)]
      const e1 = b.map((x, k) => x - a[k])
      const e2 = c.map((x, k) => x - a[k])
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
      rays.set(n[0] * d[0] + n[1] * d[1] + n[2] * d[2] > 0 ? [0, 0, 0, -0.2 * best] : [...shade(n), best], at)
    }
  }
  return rays
}

function bake(layout: Layout, tris: Float32Array, miss: (d: number[]) => number[], shade: (n: number[]) => number[], R = 256) {
  const vol = emptyVolume(layout)
  const fixed = rayDirs(R)
  for (let i = 0; i < 3; i++) relocate(vol, trace(vol, tris, fixed, miss, shade), fixed)
  const active = classify(vol, trace(vol, tris, fixed, miss, shade), fixed)
  const dirs = rayDirs(R, rng(3))
  const acc = new Float32Array(probeCount(layout) * DEP * DEP * 3)
  const g = blend(vol, trace(vol, tris, dirs, miss, shade), weights(dirs), acc)
  while (!g.next().done);
  return { vol, active }
}

describe('octahedral map', () => {
  it('round-trips directions and square points', () => {
    const r = rng(1)
    for (let i = 0; i < 2000; i++) {
      const v = [r() - 0.5, r() - 0.5, r() - 0.5]
      const len = Math.hypot(...v)
      const d = v.map(x => x / len)
      const [u, w] = octEncode(d)
      expect(angle(octDecode(u, w), d)).toBeLessThan(1e-5)
      const uv = [r() * 2 - 1, r() * 2 - 1]
      const back = octEncode(octDecode(uv[0], uv[1]))
      expect(Math.hypot(back[0] - uv[0], back[1] - uv[1])).toBeLessThan(1e-5)
    }
  })
})

describe('tile borders', () => {
  it('follow the RTXGI copy rules', () => {
    const n = IRR
    for (let x = 0; x < n; x++) {
      expect(borderSource(x, -1, n)).toEqual([n - 1 - x, 0])
      expect(borderSource(x, n, n)).toEqual([n - 1 - x, n - 1])
      expect(borderSource(-1, x, n)).toEqual([0, n - 1 - x])
      expect(borderSource(n, x, n)).toEqual([n - 1, n - 1 - x])
    }
    expect([borderSource(-1, -1, n), borderSource(n, -1, n), borderSource(-1, n, n), borderSource(n, n, n)]).toEqual([[n - 1, n - 1], [0, n - 1], [n - 1, 0], [0, 0]])
  })

  it('copy the texel next to them across the octahedral fold', () => {
    for (const n of [IRR, DEP]) {
      const t = texelDirs(n)
      const dir = (i: number, j: number) => t.subarray((j * n + i) * 3, (j * n + i) * 3 + 3)
      const step = Math.max(...Array.from({ length: n - 1 }, (_, i) => Math.max(angle(dir(i, 0), dir(i + 1, 0)), angle(dir(0, i), dir(0, i + 1)))))
      for (let j = -1; j <= n; j++) {
        for (let i = -1; i <= n; i++) {
          if (i >= 0 && i < n && j >= 0 && j < n) continue
          const inner = dir(Math.min(n - 1, Math.max(0, i)), Math.min(n - 1, Math.max(0, j)))
          expect(angle(dir(...(borderSource(i, j, n) as [number, number])), inner)).toBeLessThanOrEqual(step * 1.5)
        }
      }
    }
  })
})

describe('probe blending', () => {
  // V1: a probe under the open sky matches the sky oracle within 3%
  const { vol } = bake(grid([-1, -1, -1], [1, 1, 1], 1), new Float32Array(), d => skyRadiance(sky, d), () => [0, 0, 0], 1024)

  it('an open-sky probe matches the sky oracle within 3% (V1)', () => {
    const t = texelDirs(IRR)
    const [iw] = atlasSize(vol.layout, IRR)
    let energy = 0
    for (let k = 0; k < IRR * IRR; k++) {
      const n = Array.from(t.subarray(k * 3, k * 3 + 3))
      const want = skyReference(sky, n, 128)
      const at = ((1 + Math.floor(k / IRR)) * iw + 1 + (k % IRR)) * 4
      for (let c = 0; c < 3; c++) {
        expect(Math.abs(vol.irradiance[at + c] - want[c]) / want[c]).toBeLessThan(0.03)
        energy += vol.irradiance[at + c]
      }
    }
    expect(energy).toBeGreaterThan(0)
    vol.probes[3] = 1 // classified inactive (no geometry near), which only the shading skips
    // the shaders' bilinear lookup lands on the same texels (between centres it interpolates: 6×6 is coarse at a hard horizon)
    for (let k = 0; k < IRR * IRR; k++) {
      const n = Array.from(t.subarray(k * 3, k * 3 + 3))
      const got = sampleVolume(vol, [0, 0, 0], n, n, false)
      skyReference(sky, n, 128).forEach((w, c) => expect(Math.abs(got[c] - w) / w).toBeLessThan(0.03))
    }
  })

  it('border texels equal their source texels', () => {
    for (const [atlas, n, ch] of [[vol.irradiance, IRR, 4], [vol.depth, DEP, 2]] as const) {
      const [w] = atlasSize(vol.layout, n)
      for (let j = -1; j <= n; j++) {
        for (let i = -1; i <= n; i++) {
          const [si, sj] = borderSource(i, j, n)
          for (let c = 0; c < ch; c++) expect(atlas[((1 + j) * w + 1 + i) * ch + c]).toBe(atlas[((1 + sj) * w + 1 + si) * ch + c])
        }
      }
    }
  })
})

describe('visibility', () => {
  // V2: a 2 cm wall between probe columns, bright on its left face, black on its right; nothing else lit
  const tris = new Float32Array(slab([-0.01, -10, -10], [0.01, 10, 10]))
  const layout = grid([-1, -1, -1], [1, 1, 1], 4) // probe columns at x = ±0.25, ±0.75
  const { vol, active } = bake(layout, tris, () => [0, 0, 0], n => (n[0] < 0 ? [1, 1, 1] : [0, 0, 0]))

  it('lights the probes facing the bright face', () => {
    expect(active).toBeGreaterThan(0)
    expect(sampleVolume(vol, [-0.2, 0, 0], [1, 0, 0], [-1, 0, 0])[0]).toBeGreaterThan(0.5)
  })

  it('a thin wall does not leak at default density (V2)', () => {
    // the right face looks at a black sky: the truth is 0
    const leak = (vis: boolean) => sampleVolume(vol, [0.01, 0.1, 0.05], [1, 0, 0], [1, 0, 0], vis)[0]
    expect(leak(false)).toBeGreaterThan(0.03) // without the Chebyshev test the bright side bleeds through
    expect(leak(true)).toBeLessThan(0.005)
    expect(leak(true)).toBeLessThan(leak(false) / 10)
  })
})

describe('relocation and classification', () => {
  it('moves a probe out of a floor slab and turns off probes far from geometry', () => {
    const tris = new Float32Array(slab([-10, -0.2, -10], [10, 0, 10]))
    // 2×2×2 probes, spacing 0.5: the lower ones start 0.1 inside the slab, the upper ones float 0.4 above it
    const layout = { ...grid([-0.5, -0.35, -0.5], [0.5, 0.65, 0.5], 2) }
    const { vol, active } = bake(layout, tris, () => [1, 1, 1], () => [0.5, 0.5, 0.5])
    for (let p = 0; p < 8; p++) {
      const y = probePosition(layout, p)[1] + vol.probes[p * 4 + 1]
      if (Math.floor(p / 2) % 2 === 0) { // y = 0 row (x fastest, then y)
        expect(probePosition(layout, p)[1]).toBeCloseTo(-0.1)
        expect(y).toBeGreaterThan(0) // out of the slab
        expect(vol.probes[p * 4 + 3]).toBe(1)
      }
      else {
        expect(y).toBeCloseTo(0.4) // nothing near: stays home
        expect(vol.probes[p * 4 + 3]).toBe(1) // the floor is within one spacing below
      }
    }
    expect(active).toBe(8)
    // a probe with no surface within a spacing on every axis is inactive
    const far = bake(grid([-0.5, 2, -0.5], [0.5, 3, 0.5], 1), tris, () => [1, 1, 1], () => [0.5, 0.5, 0.5])
    expect(far.active).toBe(0)
  })
})

describe('example scene', () => {
  it('gathers every box and lights a coarse volume', async () => {
    const { tris, albedo } = gather(await demoDocument(), 0.8)
    expect(tris.length / 9).toBe(7 * 12)
    expect(albedo.length / 4).toBe(7 * 12)
    for (let t = 0; t < albedo.length / 4; t++) for (let c = 0; c < 3; c++) expect(albedo[t * 4 + c]).toBeGreaterThan(0)
    const lo = [0, 1, 2].map(k => Math.min(...tris.filter((_, i) => i % 3 === k)))
    const hi = [0, 1, 2].map(k => Math.max(...tris.filter((_, i) => i % 3 === k)))
    const { vol, active } = bake(grid(lo, hi, 4), tris, d => skyRadiance(sky, d), () => [0.4, 0.4, 0.4], 64)
    expect(active).toBeGreaterThan(0)
    expect(vol.irradiance.reduce((s, x, i) => s + (i % 4 < 3 ? x : 0), 0)).toBeGreaterThan(0)
  })
})
