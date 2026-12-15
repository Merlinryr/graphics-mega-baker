// Tessendorf, "Simulating Ocean Water" (2001): Phillips spectrum, h0(k), h(k, t) with deep-water dispersion, inverse FFT.
// The CPU parts here are the GPU kernels' oracle: `stage` is the same Stockham pass as FFT in bake.ts, thread for thread.
import { rng } from '../bluenoise/vnc'

export const G = 9.81
export interface Sea { n: number, size: number, wind: number, dir: number, amplitude: number, seed: number }

/** Wave number of grid index i in FFT order (0 … n/2−1, then −n/2 … −1), so the inverse DFT lands on x = i · size / n. */
export const kOf = (i: number, n: number, size: number) => (2 * Math.PI / size) * (i < n / 2 ? i : i - n)

/** Phillips (eq. 40–41) with Δk², so heights do not depend on the grid: A e^(−1/(kL)²) / k⁴ |k̂·ŵ|² e^(−k²ℓ²), L = V²/g, ℓ = L/1000. */
export function phillips(kx: number, kz: number, s: Sea) {
  const k2 = kx * kx + kz * kz
  if (!k2) return 0
  const L = s.wind * s.wind / G
  const c = kx * Math.cos(s.dir) + kz * Math.sin(s.dir)
  const dk = 2 * Math.PI / s.size
  return s.amplitude * Math.exp(-1 / (k2 * L * L)) / (k2 * k2) * (c * c / k2) * Math.exp(-k2 * L * L * 1e-6) * dk * dk
}

/**
 * Per texel: h0(k) and conj h0(−k) as vec4 (eq. 42, Gaussian ξ), ω(k) = √(gk) (eq. 30), quantised to multiples of
 * 2π/period when looping (eq. 32). `expected` is E[mean h²] = Σ (P(k) + P(−k)), the spectrum's energy.
 */
export function initial(s: Sea, period = 0) {
  const { n } = s
  const r = rng(s.seed)
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())
  const h = new Float32Array(n * n * 2)
  const omega = new Float32Array(n * n)
  const w0 = period ? 2 * Math.PI / period : 0
  let expected = 0
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const i = z * n + x
      const kx = kOf(x, n, s.size)
      const kz = kOf(z, n, s.size)
      // the Nyquist row and column alias −k onto k, which would break the Hermitian symmetry of the slope spectra: zeroed
      const p = x === n / 2 || z === n / 2 ? 0 : phillips(kx, kz, s)
      const a = Math.sqrt(p / 2)
      h[2 * i] = gauss() * a
      h[2 * i + 1] = gauss() * a
      expected += 2 * p
      const w = Math.sqrt(G * Math.hypot(kx, kz))
      omega[i] = w0 ? Math.floor(w / w0) * w0 : w
    }
  }
  const h0 = new Float32Array(n * n * 4)
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const i = z * n + x
      const m = ((n - z) % n) * n + (n - x) % n
      h0[4 * i] = h[2 * i]
      h0[4 * i + 1] = h[2 * i + 1]
      h0[4 * i + 2] = h[2 * m]
      h0[4 * i + 3] = -h[2 * m + 1]
    }
  }
  return { h0, omega, expected }
}

/**
 * h(k, t) = h0 e^(iωt) + conj h0(−k) e^(−iωt) (eq. 43), times the complex multiplier of each packed field. Two real fields share one
 * complex FFT (A + iB): 0 = h + i ∂h/∂x · 1 = ∂h/∂z + i Dx · 2 = Dz + i ∂Dx/∂x · 3 = ∂Dz/∂z + i ∂Dx/∂z, with D = −i k/|k| h (eq. 44).
 * Field-major (f n² + i), interleaved re/im. Mirrors SPECTRUM in bake.ts.
 */
export function spectrum(n: number, size: number, h0: Float32Array, omega: Float32Array, t: number) {
  const out = new Float64Array(8 * n * n)
  const put = (f: number, i: number, mr: number, mi: number, hr: number, hi: number) => {
    const o = 2 * (f * n * n + i)
    out[o] = mr * hr - mi * hi
    out[o + 1] = mr * hi + mi * hr
  }
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const i = z * n + x
      const kx = kOf(x, n, size)
      const kz = kOf(z, n, size)
      const k = Math.hypot(kx, kz)
      const ik = k ? 1 / k : 0
      const c = Math.cos(omega[i] * t)
      const s = Math.sin(omega[i] * t)
      const hr = h0[4 * i] * c - h0[4 * i + 1] * s + h0[4 * i + 2] * c + h0[4 * i + 3] * s
      const hi = h0[4 * i] * s + h0[4 * i + 1] * c + h0[4 * i + 3] * c - h0[4 * i + 2] * s
      put(0, i, 1 - kx, 0, hr, hi)
      put(1, i, kx * ik, kz, hr, hi)
      put(2, i, 0, (kx * kx - kz) * ik, hr, hi)
      put(3, i, kz * kz * ik, kx * kz * ik, hr, hi)
    }
  }
  return out
}

/** One radix-2 Stockham pass of an inverse DFT (Govindaraju et al. 2008), over `count` n² complex fields, along rows or columns. */
export function stage(src: Float64Array, dst: Float64Array, n: number, ns: number, cols: boolean, count: number) {
  const half = n / 2
  for (let y = 0; y < count * n; y++) {
    const base = Math.floor(y / n) * n * n
    const line = y % n
    const at = (i: number) => 2 * (base + (cols ? i * n + line : line * n + i))
    for (let j = 0; j < half; j++) {
      const k = j % ns
      const wr = Math.cos(Math.PI * k / ns)
      const wi = Math.sin(Math.PI * k / ns)
      const a = at(j)
      const b = at(j + half)
      const br = src[b] * wr - src[b + 1] * wi
      const bi = src[b] * wi + src[b + 1] * wr
      const d = Math.floor(j / ns) * 2 * ns + k
      const p = at(d)
      const q = at(d + ns)
      dst[p] = src[a] + br
      dst[p + 1] = src[a + 1] + bi
      dst[q] = src[a] - br
      dst[q + 1] = src[a + 1] - bi
    }
  }
}

/** Unnormalised 2D inverse DFT of `count` fields: f(x) = Σ F(k) e^(ik·x), log2 n row passes then log2 n column passes. */
export function ifft2(data: Float64Array, n: number, count: number) {
  let [a, b] = [Float64Array.from(data), new Float64Array(data.length)]
  for (const cols of [false, true]) {
    for (let ns = 1; ns < n; ns *= 2) {
      stage(a, b, n, ns, cols, count)
      ;[a, b] = [b, a]
    }
  }
  return a
}
