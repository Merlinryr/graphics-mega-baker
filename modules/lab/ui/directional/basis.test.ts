import { describe, expect, it } from 'vitest'
import { evaluate, fibonacci, project } from './basis'

const dirs = fibonacci(4096)
const test = fibonacci(64, 1)
const each = (fn: (d: number[]) => void) => { for (let i = 0; i < 64; i++) fn(Array.from(test.subarray(i * 4, i * 4 + 3))) }

describe('directional basis', () => {
  it('fibonacci directions are unit length and average to zero', () => {
    const sum = [0, 0, 0]
    for (let i = 0; i < dirs.length / 4; i++) {
      expect(Math.hypot(dirs[i * 4], dirs[i * 4 + 1], dirs[i * 4 + 2])).toBeCloseTo(1, 5)
      for (let k = 0; k < 3; k++) sum[k] += dirs[i * 4 + k]
    }
    sum.forEach(s => expect(Math.abs(s) / 4096).toBeLessThan(1e-3))
  })

  it('an open point reads 1 in every direction, in every encoding', () => {
    const { sh, axis } = project(dirs, () => 1, 45)
    expect(axis).toEqual([1, 1, 1, 1, 1, 1])
    each(d => (['axis6', 'sh1', 'sh2'] as const).forEach(e => expect(evaluate(e, sh, axis, d)).toBeCloseTo(1, 3)))
  })

  it('a ground plane under the point (open above, blocked below)', () => {
    const { sh, axis } = project(dirs, d => d[1] > 0 ? 1 : 0, 45)
    ;[0.5, 1, 0.5, 0.5, 0, 0.5].forEach((v, a) => expect(axis[a]).toBeCloseTo(v, 1)) // ±x and ±z cones straddle the horizon evenly
    expect(evaluate('sh2', sh, axis, [0, 1, 0])).toBeGreaterThan(0.9)
    expect(evaluate('sh2', sh, axis, [0, -1, 0])).toBeLessThan(0.1)
    expect(evaluate('sh1', sh, axis, [1, 0, 0])).toBeCloseTo(0.5, 2) // L0 is the open fraction
  })
})
