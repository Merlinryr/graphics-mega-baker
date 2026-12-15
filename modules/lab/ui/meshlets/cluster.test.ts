import { describe, expect, it } from 'vitest'
import { buildDag, C, coneCulled, decode, encode, inCut, knot, lod0Indices, projected, STRIDE } from './cluster'

const O = { maxVertices: 64, maxTriangles: 124, coneWeight: 0.25, group: 8 }
const mesh = knot(256, 32)
const dag = await buildDag(mesh.positions, mesh.indices, O)
const count = dag.clusters.length / STRIDE
const K = 540 / Math.tan(Math.PI / 6) // 1080p, 60° fov
// deterministic eyes around and inside the knot's reach
const eyes = Array.from({ length: 24 }, (_, i) => {
  const [a, b, r] = [i * 2.4, Math.sin(i * 1.7), 0.6 + (i % 6) * 1.5]
  return [Math.cos(a) * Math.cos(b) * r, Math.sin(b) * r, Math.sin(a) * Math.cos(b) * r]
})

function corners(c: number) {
  const [vo, to, tc] = [dag.ints[c * STRIDE], dag.ints[c * STRIDE + 2], dag.ints[c * STRIDE + 3]]
  return Array.from({ length: tc * 3 }, (_, k) => dag.vertices[vo + dag.triangles[to + k]])
}
const key = (a: number, b: number, c: number) => { const m = Math.min(a, b, c); return m === a ? `${a},${b},${c}` : m === b ? `${b},${c},${a}` : `${c},${a},${b}` }

it('builds a multi-level DAG', () => {
  expect(dag.lod0).toBeGreaterThan(16384 / 124)
  expect(count).toBeGreaterThan(dag.lod0 * 1.5)
  expect(dag.levels).toBeGreaterThan(3)
})

it('covers every source triangle exactly once at level 0 (V1), in the GLB index order', () => {
  const idx = lod0Indices(dag)
  expect(idx.length).toBe(mesh.indices.length)
  const tri = (a: ArrayLike<number>) => Array.from({ length: a.length / 3 }, (_, t) => key(a[t * 3], a[t * 3 + 1], a[t * 3 + 2])).sort()
  expect(tri(idx)).toEqual(tri(mesh.indices))
  for (let c = 0; c < count; c++) expect(dag.ints[c * STRIDE + C.level] === 0).toBe(c < dag.lod0)
})

it('respects the meshlet limits', () => {
  for (let c = 0; c < count; c++) {
    const [vc, tc] = [dag.ints[c * STRIDE + 1], dag.ints[c * STRIDE + 3]]
    expect(tc).toBeGreaterThan(0)
    expect(tc).toBeLessThanOrEqual(O.maxTriangles)
    expect(vc).toBeLessThanOrEqual(O.maxVertices)
    for (let k = 0; k < tc * 3; k++) expect(dag.triangles[dag.ints[c * STRIDE + 2] + k]).toBeLessThan(vc)
  }
})

it('never cone-culls a cluster with a front-facing triangle (brute force)', () => {
  const p = dag.positions
  let culled = 0
  for (const e of eyes) {
    for (let c = 0; c < count; c++) {
      if (!coneCulled(dag, c, e)) continue
      culled++
      const v = corners(c)
      for (let t = 0; t < v.length; t += 3) {
        const [a, b, d] = [v[t] * 3, v[t + 1] * 3, v[t + 2] * 3]
        const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]]
        const w = [p[d] - p[a], p[d + 1] - p[a + 1], p[d + 2] - p[a + 2]]
        const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
        expect(n[0] * (e[0] - p[a]) + n[1] * (e[1] - p[a + 1]) + n[2] * (e[2] - p[a + 2])).toBeLessThanOrEqual(0)
      }
    }
  }
  expect(culled).toBeGreaterThan(0)
})

it('has monotonic errors and parent spheres that contain their children', () => {
  const f = dag.clusters
  let linked = 0
  for (let c = 0; c < count; c++) {
    const r = c * STRIDE
    if (f[r + C.parentError] === Infinity) continue
    linked++
    expect(f[r + C.parentError]).toBeGreaterThanOrEqual(f[r + C.selfError])
    const d = Math.hypot(f[r + C.parent] - f[r + C.self], f[r + C.parent + 1] - f[r + C.self + 1], f[r + C.parent + 2] - f[r + C.self + 2])
    expect(d + f[r + C.self + 3]).toBeLessThanOrEqual(f[r + C.parent + 3])
    for (const e of eyes) expect(projected(dag, c, 'parent', e, K)).toBeGreaterThanOrEqual(projected(dag, c, 'self', e, K))
  }
  expect(linked).toBeGreaterThan(dag.lod0)
})

it('every cut is a closed surface with each triangle once, under the error target (V2)', () => {
  const lod0Tris = mesh.indices.length / 3
  for (const e of eyes.filter((_, i) => i % 4 === 0)) {
    for (const t of [0.25, 1, 4, 32, 1e9]) {
      const edges = new Map<string, number>()
      const seen = new Set<string>()
      let tris = 0
      for (let c = 0; c < count; c++) {
        if (!inCut(dag, c, e, K, t)) continue
        expect(projected(dag, c, 'self', e, K)).toBeLessThanOrEqual(t)
        const v = corners(c)
        for (let i = 0; i < v.length; i += 3) {
          tris++
          const k = key(v[i], v[i + 1], v[i + 2])
          expect(seen.has(k)).toBe(false)
          seen.add(k)
          for (let j = 0; j < 3; j++) {
            const [a, b] = [v[i + j], v[i + ((j + 1) % 3)]]
            const ek = a < b ? `${a},${b}` : `${b},${a}`
            edges.set(ek, (edges.get(ek) ?? 0) + 1)
          }
        }
      }
      expect(tris).toBeGreaterThan(0)
      // coarse roots may pinch the tube into non-manifold edges (4 uses); a crack or an overlap leaves an odd count
      for (const [ek, n] of edges) expect(t > 32 ? n % 2 : n, `edge ${ek} at t=${t}`).toBe(t > 32 ? 0 : 2)
      if (t === 1e9) expect(tris).toBeLessThan(lod0Tris / 4)
    }
  }
})

it('round-trips through meshlets.bin', () => {
  const { bin, entries } = encode([dag, dag])
  expect(bin.byteLength % 4).toBe(0)
  const [a, b] = decode(entries, bin.buffer)
  for (const d of [a, b]) {
    expect(d.clusters).toEqual(dag.clusters)
    expect(d.ints).toEqual(dag.ints)
    expect(d.vertices).toEqual(dag.vertices)
    expect(d.triangles).toEqual(dag.triangles)
    expect(d.positions).toEqual(dag.positions)
    expect([d.lod0, d.levels]).toEqual([dag.lod0, dag.levels])
  }
})

describe('options', () => {
  it('honours small meshlets', async () => {
    const d = await buildDag(mesh.positions, mesh.indices, { ...O, maxVertices: 32, maxTriangles: 32 })
    for (let c = 0; c < d.clusters.length / STRIDE; c++) expect(d.ints[c * STRIDE + 3]).toBeLessThanOrEqual(32)
  })
})
