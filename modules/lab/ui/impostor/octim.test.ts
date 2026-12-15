import { describe, expect, it } from 'vitest'
import { hitTri } from '../../../../src/utils/bvh'
import { addView, atlas, boundingSphere, cellToDir, check, decodeStrips, dirToGrid, frameBasis, halfRes, type Layout, nearestFill, png, smoothFill, stripsAndSilhouette, type V3, writeGlb } from './octim'
import vectors from './test_vectors.json'

// unit cube centred at the origin, flat face normals
function cube() {
  const pos: number[] = []
  const nor: number[] = []
  for (let ax = 0; ax < 3; ax++) {
    for (const sg of [-1, 1]) {
      const [u, v] = [(ax + 1) % 3, (ax + 2) % 3]
      const corner = (a: number, b: number) => { const p = [0, 0, 0]; p[ax] = sg * 0.5; p[u] = a; p[v] = b; return p }
      const q = [corner(-0.5, -0.5), corner(0.5, -0.5), corner(0.5, 0.5), corner(-0.5, 0.5)]
      for (const c of [0, 1, 2, 0, 2, 3]) {
        pos.push(...q[c])
        nor.push(...[0, 1, 2].map(k => (k === ax ? sg : 0)))
      }
    }
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor) }
}

type Cube = ReturnType<typeof cube>

/** CPU twin of render.ts for a red cube: the passes Baker.add_view takes, k×k stratified samples per texel. */
function renderView(m: Cube, f: V3, c: V3, r: number, s: number, k: number) {
  const [rt, up] = frameBasis(f)
  const [color, alpha, normal, distance] = [new Float32Array(s * s * 3), new Float32Array(s * s), new Float32Array(s * s * 3), new Float32Array(s * s)]
  for (let px = 0; px < s * s; px++) {
    let d = 0
    for (let sub = 0; sub < k * k; sub++) {
      const x = ((px % s) + ((sub % k) + 0.5) / k) / s * 2 - 1
      const y = 1 - (Math.floor(px / s) + (Math.floor(sub / k) + 0.5) / k) / s * 2
      const o = [0, 1, 2].map(q => c[q] + f[q] * 2 * r + (rt[q] * x + up[q] * y) * r)
      let [best, tri] = [Infinity, -1]
      for (let t = 0; t < m.pos.length / 9; t++) {
        const h = hitTri(m.pos, t, o, f.map(v => -v))
        if (h < best) [best, tri] = [h, t]
      }
      if (tri < 0) continue
      color[px * 3] += 1 / (k * k) // premultiplied by coverage, as the Diffuse Color pass
      alpha[px] += 1 / (k * k)
      for (let q = 0; q < 3; q++) normal[px * 3 + q] += m.nor[tri * 9 + q]
      d += best
    }
    distance[px] = alpha[px] > 0 ? d / (alpha[px] * k * k) : Infinity
  }
  return { color, alpha, normal, distance }
}

async function bakeCube(grid: number, cell: number) {
  const m = cube()
  const { center, radius } = boundingSphere(m.pos)
  const a = atlas({ grid, cell, layout: 'hemi', radius, center, cutoff: 0.5 })
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      const p = renderView(m, cellToDir(i, j, grid, 'hemi'), center, radius, cell, 2)
      await addView(a, i, j, p.color, p.alpha, p.normal, p.distance, true)
    }
  }
  return a
}

describe('octim spec core', () => {
  it('matches the spec test vectors (§3.1, §3.3)', () => {
    for (const t of vectors) {
      const f = cellToDir(t.cell[0], t.cell[1], t.grid, t.layout as Layout)
      const [r, u] = frameBasis(f)
      for (let q = 0; q < 3; q++) {
        expect(f[q]).toBeCloseTo(t.dir[q], 6)
        expect(r[q]).toBeCloseTo(t.right[q], 6)
        expect(u[q]).toBeCloseTo(t.up[q], 6)
      }
    }
  })

  it('round-trips every cell through direction → grid point (§3.2)', () => {
    for (const layout of ['hemi', 'full'] as const) {
      for (const n of [8, 9]) {
        for (let j = 0; j < n; j++) {
          for (let i = 0; i < n; i++) {
            const f = cellToDir(i, j, n, layout)
            const g = dirToGrid(f, n, layout).map(v => +v.toFixed(6))
            // the full layout's outer border is mirrored (each edge view exists twice), so compare directions there
            const [gi, gj] = g.map(Math.round)
            expect(Math.abs(g[0] - gi) + Math.abs(g[1] - gj)).toBe(0)
            cellToDir(gi, gj, n, layout).forEach((v, q) => expect(v).toBeCloseTo(f[q], 9))
            if (layout === 'hemi' || (i % (n - 1) && j % (n - 1))) expect(g).toEqual([i, j])
          }
        }
      }
    }
  })

  it('encodes strips outward and the silhouette around every counted texel (§5, §6)', () => {
    const s = 64
    const a8 = new Uint8Array(s * s)
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) if (Math.hypot(x + 0.5 - 32, y + 0.5 - 32) < 30) a8[y * s + x] = 255
    const { left, right, silhouette } = stripsAndSilhouette(a8, s)
    const rows = decodeStrips(left, right)
    expect(rows.every(Boolean)).toBe(true) // the disc reaches every row
    for (const [r, row] of rows.entries()) {
      const band = Array.from({ length: s / 8 }, (_, k) => s - (r + 1) * (s / 8) + k)
      const xs = band.flatMap(y => Array.from({ length: s }, (_, x) => x).filter(x => a8[y * s + x]))
      expect(row![0]).toBeLessThanOrEqual(Math.min(...xs) / s)
      expect(row![1]).toBeGreaterThanOrEqual((Math.max(...xs) + 1) / s)
    }
    expect(silhouette).toBeGreaterThanOrEqual(30 / s)
    expect(stripsAndSilhouette(new Uint8Array(s * s), s)).toEqual({ left: 0xFFFFFFFF, right: 0, silhouette: 0 }) // every row (15, 0)
  })

  it('fills empty texels from the cell: smooth for colour, nearest for depth (§4.4)', () => {
    const s = 8
    const known = new Uint8Array(s * s)
    const v = new Float32Array(s * s)
    known[0] = 1; v[0] = 0.2
    known[63] = 1; v[63] = 0.8
    const near = v.slice()
    nearestFill(near, known, s)
    expect(near[1]).toBeCloseTo(0.2) // next to texel 0
    expect(near[62]).toBeCloseTo(0.8)
    smoothFill(v, known, s, 1)
    expect(v.every(x => x >= 0.2 - 1e-6 && x <= 0.8 + 1e-6)).toBe(true)
    expect([v[0], v[63]]).toEqual([Math.fround(0.2), Math.fround(0.8)])
  })
})

describe('impostor bake (CPU-rendered cube)', () => {
  it('writes a glb that passes the spec checker, with the analytic coverage and depth', async () => {
    const [grid, cell] = [4, 32]
    const a = await bakeCube(grid, cell)
    expect(a.radius).toBeCloseTo(Math.sqrt(0.75), 6)
    const glb = writeGlb(a, [await png(a.albedo), await png(a.normalDepth)])
    const report = check(glb)
    expect(report.errors).toEqual([])
    expect(report.ok).toBe(true)

    // front view, hemi cell (0, N-1): a unit square in a 2R-wide cell covers (1 / 2R)² of it
    const w = grid * cell
    let cover = 0
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) cover += a.albedo.data[(y * w + x) * 4 + 3] / 255
    expect(Math.abs(cover / cell ** 2 - 1 / (4 * a.radius * a.radius))).toBeLessThan(0.02)
    const mid = ((cell / 2) * w + cell / 2) * 4
    expect(a.albedo.data.slice(mid, mid + 4)).toEqual(new Uint8ClampedArray([255, 0, 0, 255]))
    expect(a.normalDepth.data[mid + 2]).toBe(255) // normal +Z
    expect(a.normalDepth.data[mid + 3] / 255).toBeCloseTo(0.5 - 0.5 / (2 * a.radius), 2)
    expect(a.albedo.data[0]).toBeGreaterThan(200) // empty corner texel filled with the cell's colour, not black
    expect((report as { strip_area?: { min: number } }).strip_area!.min).toBeGreaterThan(0) // every view draws part of the card
  })

  it('writes a half-resolution file that passes the checker (cell / 2)', async () => {
    const h = halfRes(await bakeCube(2, 32))
    expect(h.cell).toBe(16)
    expect(check(writeGlb(h, [await png(h.albedo), await png(h.normalDepth)])).ok).toBe(true)
  })

  it('validates like Baker: arguments, view shapes and missing views', async () => {
    const o = { grid: 2, cell: 16, layout: 'hemi' as Layout, radius: 1, center: [0, 0, 0] as V3, cutoff: 0.5 }
    expect(() => atlas({ ...o, cell: 12 })).toThrow(/multiple of 8/)
    expect(() => atlas({ ...o, cutoff: 0.3 })).toThrow(/alpha_cutoff/)
    const a = atlas(o)
    await expect(addView(a, 2, 0, new Float32Array(768), new Float32Array(256), new Float32Array(768), new Float32Array(256))).rejects.toThrow(/outside/)
    await expect(addView(a, 0, 0, new Float32Array(3), new Float32Array(256), new Float32Array(768), new Float32Array(256))).rejects.toThrow(/color/)
    expect(() => writeGlb(a, [])).toThrow(/4 of 4 views were never added/)
  })

  it('rejects broken files', () => {
    expect(check(new Uint8Array(32)).ok).toBe(false)
  })
})
