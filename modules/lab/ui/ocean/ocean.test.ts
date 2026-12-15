import { describe, expect, it } from 'vitest'
import { rng } from '../bluenoise/vnc'
import { seamRatio } from '../seam'
import { ifft2, initial, kOf, type Sea, spectrum } from './ocean'

const sea = (seed = 1, n = 32): Sea => ({ n, size: 60, wind: 9, dir: 0.4, amplitude: 0.0081, seed })

/** Brute-force f(x) = Σ F(k) e^(2πi k·x / n) of one n² complex field. */
function dft(F: Float64Array, n: number) {
  const out = new Float64Array(2 * n * n)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      for (let v = 0; v < n; v++) {
        for (let u = 0; u < n; u++) {
          const a = 2 * Math.PI * (u * x + v * y) / n
          const [re, im] = [F[2 * (v * n + u)], F[2 * (v * n + u) + 1]]
          out[2 * (y * n + x)] += re * Math.cos(a) - im * Math.sin(a)
          out[2 * (y * n + x) + 1] += re * Math.sin(a) + im * Math.cos(a)
        }
      }
    }
  }
  return out
}

/** h(k, t) alone (eq. 43), the oracle for the packed spectrum. */
function heights(s: Sea, h0: Float32Array, omega: Float32Array, t: number) {
  const out = new Float64Array(2 * s.n * s.n)
  for (let i = 0; i < s.n * s.n; i++) {
    const [c, w] = [Math.cos(omega[i] * t), Math.sin(omega[i] * t)]
    out[2 * i] = h0[4 * i] * c - h0[4 * i + 1] * w + h0[4 * i + 2] * c + h0[4 * i + 3] * w
    out[2 * i + 1] = h0[4 * i] * w + h0[4 * i + 1] * c + h0[4 * i + 3] * c - h0[4 * i + 2] * w
  }
  return out
}
const maxAbs = (a: ArrayLike<number>) => Array.from(a).reduce((m, v) => Math.max(m, Math.abs(v)), 0)

describe('ocean', () => {
  it('stockham FFT matches the naive DFT', () => {
    const n = 16
    const r = rng(3)
    const F = Float64Array.from({ length: 4 * n * n }, () => r() * 2 - 1)
    const fast = ifft2(F, n, 2)
    for (const f of [0, 1]) {
      const slow = dft(F.subarray(f * 2 * n * n, (f + 1) * 2 * n * n), n)
      const got = fast.subarray(f * 2 * n * n, (f + 1) * 2 * n * n)
      expect(maxAbs(got.map((v, i) => v - slow[i]))).toBeLessThan(1e-9)
    }
  })

  it('h(k, t) is Hermitian, so the height is real and the packed fields unpack', () => {
    const s = sea()
    const { n } = s
    const { h0, omega } = initial(s)
    const H = heights(s, h0, omega, 1.7)
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        const [i, m] = [z * n + x, ((n - z) % n) * n + (n - x) % n]
        expect(H[2 * m]).toBeCloseTo(H[2 * i], 12)
        expect(H[2 * m + 1]).toBeCloseTo(-H[2 * i + 1], 12)
      }
    }
    const h = dft(H, n)
    const scale = maxAbs(h)
    expect(scale).toBeGreaterThan(0.05)
    expect(maxAbs(h.filter((_, i) => i % 2))).toBeLessThan(scale * 1e-9)
    // field 0 = h + i ∂h/∂x: its real part is the height, its imaginary part the x slope, the DFT of i kx h(k)
    const packed = ifft2(spectrum(n, s.size, h0, omega, 1.7), n, 4)
    const ikh = H.map((_, j) => (j % 2 ? H[j - 1] : -H[j + 1]) * kOf((j >> 1) % n, n, s.size))
    const slope = dft(ikh, n)
    for (let i = 0; i < n * n; i++) {
      expect(packed[2 * i]).toBeCloseTo(h[2 * i], 9)
      expect(packed[2 * i + 1]).toBeCloseTo(slope[2 * i], 9)
    }
  })

  it('carries the Phillips energy within 5% (Parseval, mean of 24 seeds)', () => {
    let ratio = 0
    for (let seed = 1; seed <= 24; seed++) {
      const s = { ...sea(seed, 64), size: 500, wind: 10 } // a 60 m patch holds too few modes for a 5% check
      const { h0, omega, expected } = initial(s)
      const H = heights(s, h0, omega, 0.5)
      let e = 0
      for (let i = 0; i < H.length; i++) e += H[i] * H[i]
      ratio += e / expected / 24
    }
    expect(Math.abs(ratio - 1)).toBeLessThan(0.05)
  })

  it('tiles and loops', () => {
    const s = sea(5)
    const { n } = s
    const period = 8
    const { h0, omega } = initial(s, period)
    const at = (t: number) => ifft2(spectrum(n, s.size, h0, omega, t), n, 4)
    const [a, b] = [at(0.25), at(0.25 + period)]
    expect(maxAbs(a.map((v, i) => v - b[i]))).toBeLessThan(maxAbs(a) * 1e-4)
    const r = seamRatio(n, 2, (x, z) => a[2 * (z * n + x)])
    expect(r).toBeGreaterThan(0.6)
    expect(r).toBeLessThan(1.5)
    expect(kOf(n / 2 - 1, n, 1)).toBeGreaterThan(0)
    expect(kOf(n / 2, n, 1)).toBeLessThan(0)
  })
})
