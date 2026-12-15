import { expect, it } from 'vitest'
import { cellAt, cellCount, grid, markNear, pack, visible } from './grid'

it('lays cubic cells along the longest side and finds the cell of a point', () => {
  const g = grid([0, 0, 0], [8, 2, 4], 4)
  expect(g).toEqual({ min: [0, 0, 0], size: 2, dims: [4, 1, 2] })
  expect(cellCount(g)).toBe(8)
  expect(cellAt(g, [3, 1, 3])).toBe(1 + 4 * (0 + 1 * 1))
  expect(cellAt(g, [-5, 9, 99])).toBe(0 + 4 * (0 + 1 * 1)) // clamped
})

it('marks objects near a cell and packs flags into per-cell bitsets', () => {
  const g = grid([0, 0, 0], [4, 1, 1], 4) // 4 × 1 × 1 cells of 1
  const one = new Uint32Array(4)
  markNear(g, [{ lo: [0.2, 0.2, 0.2], hi: [0.4, 0.4, 0.4] }], 0.5, one)
  expect([...one]).toEqual([1, 0, 0, 0])
  const flags = new Uint32Array(4 * 40)
  markNear(g, Array.from({ length: 40 }, (_, o) => o === 39 ? { lo: [3.4, 0, 0], hi: [3.9, 1, 1] } : { lo: [9, 9, 9], hi: [9, 9, 9] }), 0.5, flags)
  const { bits, words } = pack(flags, 4, 40)
  expect(words).toBe(2)
  expect([0, 1, 2, 3].map(c => visible(bits, words, c, 39))).toEqual([0, 0, 1, 1]) // margin reaches the neighbour
  expect(visible(bits, words, 3, 38)).toBe(0)
})
