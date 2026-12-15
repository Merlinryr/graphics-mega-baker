import { describe, expect, it } from 'vitest'
import { seamRatio } from '../seam'
import { curl, divergence, perlin, potential } from './flow'

describe('curl-noise flow', () => {
  const n = 64
  const v = curl(potential(n, 4, 3, 7), n)
  const mean = (a: ArrayLike<number>) => Array.from(a).reduce((s, x) => s + Math.abs(x), 0) / a.length

  it('is not empty or constant', () => {
    expect(mean(v)).toBeGreaterThan(0.005)
    expect(Math.max(...v) - Math.min(...v)).toBeGreaterThan(0.01)
  })

  it('is divergence-free', () => {
    // the same central differences commute on a periodic grid: zero up to float rounding, against a field gradient of ~mean|v|
    expect(mean(divergence(v, n))).toBeLessThan(mean(v) * 1e-5)
    const swirl = Float32Array.from(v, (x, i) => (i % 2 ? -1 : 1) * v[i ^ 1]) // the gradient field, the control: far from free
    expect(mean(divergence(swirl, n))).toBeGreaterThan(mean(v) * 0.05)
  })

  it('tiles', () => {
    for (const [x, y] of [[0.3, 1.7], [2.9, 0.05]]) expect(Math.abs(perlin(x + 4, y, 4, 3) - perlin(x, y + 8, 4, 3))).toBeLessThan(1 / 255 / 100)
    for (const c of [0, 1]) {
      const r = seamRatio(n, 2, (x, y) => v[2 * (y * n + x) + c])
      expect(r).toBeGreaterThan(0.7)
      expect(r).toBeLessThan(1.4)
    }
  })
})
