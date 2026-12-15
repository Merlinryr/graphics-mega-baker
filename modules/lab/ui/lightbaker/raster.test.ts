import { describe, expect, it } from 'vitest'
import { bruteHit, buildBvh, bvhHit, finish } from '../../../../src/utils/bvh'
import { rng } from '../bluenoise/vnc'
import { dilate, packTriangles, rasterize } from './raster'

// two unit quads (4 triangles): floor y=0 and a wall x=0
const tris = new Float32Array([
  0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1,
  0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1,
])

describe('lightmap raster', () => {
  it('packs every triangle inside the atlas and rasterises each texel once', () => {
    const res = 64
    const { uv } = packTriangles(tris, res)
    expect(uv.every(v => v >= 0 && v <= 1)).toBe(true)
    const normals = new Float32Array(tris.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0))
    const { index, items } = finish(rasterize(tris, normals, uv, res))
    const covered = index.filter(i => i >= 0).length
    expect(covered).toBe(items.length / 8)
    expect(covered).toBeGreaterThan(res * res * 0.15) // 35% of chart boxes, triangles fill about half
  })

  it('counts texels claimed twice when UV islands overlap', () => {
    const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1, 1, 0, 1]) // 2 quads stacked
    const n = new Float32Array(tris.length).fill(1)
    const { conflicts, items } = finish(rasterize(tris, n, uv, 16))
    expect(conflicts).toBeGreaterThan(items.length / 8 * 0.8) // the second quad's texels were already owned (its diagonal is edge, not overlap)
  })

  it('dilation fills the ring around filled texels', () => {
    const res = 4
    const data = new Float32Array(res * res)
    const filled = new Uint8Array(res * res)
    data[5] = 2
    filled[5] = 1
    finish(dilate(data, filled, res, 1, 1))
    expect(data[0]).toBe(2)
    expect(data[15]).toBe(0)
  })
})

describe('bvh', () => {
  it('finds the same closest hits as brute force', () => {
    const r = rng(3)
    const many = new Float32Array(9 * 300).map(() => r() * 4 - 2)
    const { nodes, tris: sorted } = finish(buildBvh(many))
    for (let i = 0; i < 200; i++) {
      const o = [r() * 6 - 3, r() * 6 - 3, r() * 6 - 3]
      const d = [r() - 0.5, r() - 0.5, r() - 0.5]
      expect(bvhHit(nodes, sorted, o, d)).toBeCloseTo(bruteHit(many, o, d), 5)
    }
  })
})
