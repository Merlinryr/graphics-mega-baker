/**
 * Real SH up to L2 in three.js `SphericalHarmonics3` order and convention: coefficients project *radiance*,
 * irradiance is the cosine-lobe convolution (A0 = π, A1 = 2π/3, A2 = π/4), so a uniform sky L gives E = πL.
 */
export function shBasis([x, y, z]: number[]) {
  return [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)]
}

/** Irradiance at normal `n` from 9 (or 4) RGB coefficients, as three's `getIrradianceAt`. */
export function shIrradiance(c: number[][], [x, y, z]: number[]) {
  const k = [0.886227, 1.023328 * y, 1.023328 * z, 1.023328 * x, 0.858086 * x * y, 0.858086 * y * z, 0.247708 * (3 * z * z - 1), 0.858086 * x * z, 0.429043 * (x * x - y * y)]
  return [0, 1, 2].map(ch => c.reduce((s, ci, i) => s + ci[ch] * k[i], 0))
}

export interface Sky { zenith: number[], horizon: number[], ground: number[], sunDir: number[], sun: number[] }

/** Same sky as the WGSL tracer: horizon→zenith by elevation above, flat ground below. */
export function skyRadiance(s: Sky, d: number[]) {
  return d[1] >= 0 ? s.horizon.map((h, i) => h + (s.zenith[i] - h) * d[1]) : s.ground
}

/**
 * Reference SH of what an unoccluded point sees, by quadrature: the sky over the sphere (or the hemisphere
 * around +Y when `hemi`), plus the sun as a delta of irradiance `sun` (perpendicular) along `sunDir`.
 */
export function skySh(s: Sky, hemi: boolean, steps = 128) {
  const c = Array.from({ length: 9 }, () => [0, 0, 0])
  for (let i = 0; i < steps; i++) {
    const cosT = hemi ? (i + 0.5) / steps : 1 - (2 * (i + 0.5)) / steps
    const sinT = Math.sqrt(1 - cosT * cosT)
    for (let j = 0; j < 2 * steps; j++) {
      const phi = (2 * Math.PI * (j + 0.5)) / (2 * steps)
      const d = [sinT * Math.cos(phi), cosT, sinT * Math.sin(phi)] // y up
      const w = ((hemi ? 2 : 4) * Math.PI) / (steps * 2 * steps)
      const L = skyRadiance(s, d)
      shBasis(d).forEach((y, k) => { for (let ch = 0; ch < 3; ch++) c[k][ch] += L[ch] * y * w })
    }
  }
  if (!hemi || s.sunDir[1] > 0) shBasis(s.sunDir).forEach((y, k) => { for (let ch = 0; ch < 3; ch++) c[k][ch] += s.sun[ch] * y })
  return c
}
