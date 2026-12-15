import { describe, expect, it } from 'vitest'
import { atlas, check, voxel } from './volume'

describe('volume atlas', () => {
  it('places every voxel exactly once', () => {
    for (const s of [32, 64, 128]) {
      const a = atlas(s)
      expect(a.cols * a.rows).toBeGreaterThanOrEqual(s)
      const seen = new Uint8Array(a.width * a.height)
      for (let z = 0; z < s; z++) for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) seen[voxel(s, a.cols, x, y, z, 0) / 4]++
      expect(seen.reduce((m, v) => Math.max(m, v), 0)).toBe(1)
      expect(seen.reduce((n, v) => n + v, 0)).toBe(s ** 3)
    }
    expect(atlas(128)).toEqual({ cols: 16, rows: 8, width: 2048, height: 1024 })
  })

  it('flags seams and constant channels', () => {
    const s = 32
    const { cols, width, height } = atlas(s)
    const b = new Uint8Array(width * height * 4)
    for (let z = 0; z < s; z++) {
      for (let y = 0; y < s; y++) {
        for (let x = 0; x < s; x++) {
          b[voxel(s, cols, x, y, z, 0)] = 127 + 120 * Math.sin(2 * Math.PI * (x + 2 * y + 3 * z) / s) // tileable
          b[voxel(s, cols, x, y, z, 1)] = x * 8 // a ramp: seam at x = 0
        }
      }
    }
    const [r, g, bl] = [0, 1, 2].map(c => check(b, s, c))
    expect(r.seam).toBeLessThan(1.3)
    expect(r.hi - r.lo).toBeGreaterThan(200)
    expect(g.seam).toBeGreaterThan(10)
    expect(bl.hi).toBe(bl.lo)
  })
})
