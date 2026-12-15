import { describe, expect, it } from 'vitest'
import { rng, spectrum, voidAndCluster } from './vnc'

function finish(n: number, seed = 1) {
  const it = voidAndCluster(n, 1.9, seed)
  let r = it.next()
  while (!r.done) r = it.next()
  return r.value
}

describe('void and cluster', () => {
  it('ranks every pixel exactly once, deterministically per seed', () => {
    const rank = finish(16)
    expect([...rank].sort((a, b) => a - b)).toEqual(Array.from({ length: 256 }, (_, i) => i))
    expect(finish(16)).toEqual(rank)
  })

  it('has far less low-frequency energy than white noise', () => {
    const n = 32
    const low = (v: ArrayLike<number>) => spectrum(v, n).radial.slice(1, 4).reduce((a, b) => a + b, 0)
    const r = rng(7)
    expect(low(Array.from(finish(n), v => v / (n * n)))).toBeLessThan(low(Array.from({ length: n * n }, r)) * 0.6)
  })
})
