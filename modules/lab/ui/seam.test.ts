import { describe, expect, it } from 'vitest'
import { seamRatio } from './seam'

describe('seam ratio', () => {
  const n = 32
  it('is ≈ 1 for a periodic grid and large for a ramp', () => {
    const wave = (x: number, y: number, z: number) => Math.sin(2 * Math.PI * (x + 2 * y) / n) + Math.cos(2 * Math.PI * 3 * z / n)
    expect(seamRatio(n, 3, wave)).toBeCloseTo(1, 1)
    expect(seamRatio(n, 2, (x, y) => x + y)).toBeGreaterThan(10)
  })
})
