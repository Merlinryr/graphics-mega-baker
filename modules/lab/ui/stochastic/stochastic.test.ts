import { describe, expect, it } from 'vitest'
import type { Pixels } from '../../../../src/utils/pixels'
import { cdf, demo, fromPixels, gaussianize, invCdf, lookup, MU, SIGMA, tile } from './stochastic'

/** Kolmogorov–Smirnov distance between two images' 8-bit histograms, worst RGB channel. */
function ks(a: Pixels, b: Pixels) {
  let worst = 0
  for (let c = 0; c < 3; c++) {
    const [ha, hb] = [new Float64Array(256), new Float64Array(256)]
    for (let i = c; i < a.data.length; i += 4) ha[a.data[i]] += 4 / a.data.length
    for (let i = c; i < b.data.length; i += 4) hb[b.data[i]] += 4 / b.data.length
    let [ca, cb] = [0, 0]
    for (let k = 0; k < 256; k++) worst = Math.max(worst, Math.abs((ca += ha[k]) - (cb += hb[k])))
  }
  return worst
}
const spread = (p: Pixels) => p.data.reduce((m, v, i) => i % 4 ? m : Math.max(m, v), 0) - p.data.reduce((m, v, i) => i % 4 ? m : Math.min(m, v), 255)

describe('histogram-preserving stochastic tiling', () => {
  const input = demo(96)

  it('inverts the normal CDF', () => {
    for (const p of [1e-4, 0.01, 0.3, 0.5, 0.9, 0.999]) expect(cdf(invCdf(p))).toBeCloseTo(p, 6)
  })

  it('makes T Gaussian and the LUT its exact inverse', () => {
    for (const decorrelate of [false, true]) {
      const g = gaussianize(input, 256, decorrelate)
      const t = Array.from(g.t.filter((_, i) => i % 3 === 0))
      const mean = t.reduce((s, v) => s + v, 0) / t.length
      expect(mean).toBeCloseTo(MU, 2)
      expect(Math.sqrt(t.reduce((s, v) => s + (v - mean) ** 2, 0) / t.length)).toBeCloseTo(SIGMA, 1)
      // LUT(T) restores the input (in the projected space), within the LUT's 256 steps
      let err = 0
      for (let i = 0; i < input.width * input.height; i++) {
        const p = [0, 1, 2].map(c => lookup(g, c, g.t[i * 3 + c]))
        for (let c = 0; c < 3; c++) err = Math.max(err, Math.abs(g.basis[c] * p[0] + g.basis[3 + c] * p[1] + g.basis[6 + c] * p[2] - input.data[i * 4 + c] / 255))
      }
      expect(err).toBeLessThan(0.05)
    }
  })

  it('keeps the input histogram (KS < 0.05) and the output is not flat', () => {
    const big = demo(192)
    for (const decorrelate of [false, true]) {
      const out = tile(gaussianize(big, 256, decorrelate), 576, 576, 3)
      expect(spread(out)).toBeGreaterThan(80)
      expect(ks(out, big)).toBeLessThan(0.05)
    }
  })

  it('beats plain linear blending, which washes the histogram toward the mean', () => {
    const g = gaussianize(input)
    const flat = { ...g, lut: Float32Array.from({ length: g.lutWidth * 3 }, (_, i) => (Math.floor(i / 3) + 0.5) / g.lutWidth) }
    const out = tile(g, 288, 288, 3)
    expect(ks(tile(flat, 288, 288, 3), input)).toBeGreaterThan(ks(out, input))
  })
})

it('rebuilds the Gaussian from baked pixels, ignoring the report\'s file names', () => {
  const px = (w: number, h: number): Pixels => ({ data: new Uint8ClampedArray(w * h * 4).fill(128), width: w, height: h })
  const report = { t: 'stochastic_t.png', lut: 'stochastic_lut.png', basis: [1, 0, 0, 0, 1, 0, 0, 0, 1], min: [0, 0, 0], extent: [1, 1, 1] }
  const g = fromPixels(px(4, 4), px(8, 1), report)
  expect(g.t).toBeInstanceOf(Float32Array)
  expect(g.lut).toBeInstanceOf(Float32Array)
  expect(tile(g, 8, 8, 1).data.some(v => v > 0)).toBe(true)
})
