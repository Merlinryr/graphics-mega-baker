import { describe, expect, it } from 'vitest'
import { jfaSteps, nearestError } from './jfa'

describe('jfa', () => {
  it('halves from the next power of two and ends with an extra 1', () => {
    expect(jfaSteps(100, 30)).toEqual([64, 32, 16, 8, 4, 2, 1, 1])
    expect(jfaSteps(1, 1)).toEqual([1, 1])
  })

  it('scores exact seeds as zero error and wrong seeds as non-zero', () => {
    const w = 8
    const mask = Array.from({ length: w * w }, (_, i) => (i % w < 4 ? 1 : 0)) // left half inside
    const exact = new Float32Array(w * w * 4)
    for (let i = 0; i < w * w; i++) {
      const x = i % w
      const y = (i / w) | 0
      exact.set(x < 4 ? [x, y, 4, y] : [3, y, x, y], i * 4)
    }
    expect(nearestError(mask, exact, w, w).max).toBe(0)
    const off = exact.map((v, i) => (i % 4 === 0 && v === 3 ? 0 : v))
    expect(nearestError(mask, off, w, w).max).toBeGreaterThan(1)
  })
})
