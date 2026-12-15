// Curl-noise flow (Bridson, Hourihan & Nordenstam 2007), in 2D: v = (∂ψ/∂y, −∂ψ/∂x) of a tileable noise potential ψ.
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
const wrap = (i: number, p: number) => ((i % p) + p) % p

/** Gradient (angle from an integer hash of the lattice point) dotted with the offset to it. */
function corner(i: number, j: number, p: number, seed: number, dx: number, dy: number) {
  let h = Math.imul(wrap(i, p), 0x27D4EB2D) ^ Math.imul(wrap(j, p), 0x165667B1) ^ Math.imul(seed + 1, 0x9E3779B9)
  h = Math.imul(h ^ (h >>> 15), 0x85EBCA6B)
  h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35)
  const a = ((h ^ (h >>> 16)) >>> 0) / 4294967296 * 2 * Math.PI
  return Math.cos(a) * dx + Math.sin(a) * dy
}

/** Perlin gradient noise with period `p` lattice cells on both axes: perlin(x + p, y) === perlin(x, y). */
export function perlin(x: number, y: number, p: number, seed: number) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  const u = fade(fx)
  const v = fade(fy)
  const a = corner(xi, yi, p, seed, fx, fy) * (1 - u) + corner(xi + 1, yi, p, seed, fx - 1, fy) * u
  const b = corner(xi, yi + 1, p, seed, fx, fy - 1) * (1 - u) + corner(xi + 1, yi + 1, p, seed, fx - 1, fy - 1) * u
  return a * (1 - v) + b * v
}

/** ψ on an n² grid: fBm of `octaves` Perlin octaves, `cells` lattice cells across the tile at the first, doubling after. */
export function potential(n: number, cells: number, octaves: number, seed: number) {
  const psi = new Float32Array(n * n)
  for (let o = 0, f = cells, amp = 1; o < octaves; o++, f *= 2, amp *= 0.5) {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) psi[y * n + x] += amp * perlin(x * f / n, y * f / n, f, seed + o * 101)
  }
  return psi
}

/** v = (∂ψ/∂y, −∂ψ/∂x) by central differences on the periodic grid (per texel, y = rows down). Interleaved xy. */
export function curl(psi: Float32Array, n: number) {
  const v = new Float32Array(2 * n * n)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x
      v[2 * i] = (psi[((y + 1) % n) * n + x] - psi[((y + n - 1) % n) * n + x]) / 2
      v[2 * i + 1] = -(psi[y * n + (x + 1) % n] - psi[y * n + (x + n - 1) % n]) / 2
    }
  }
  return v
}

/** Central-difference divergence ∂vx/∂x + ∂vy/∂y of an interleaved xy field on the periodic grid. */
export function divergence(v: ArrayLike<number>, n: number) {
  const d = new Float32Array(n * n)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      d[y * n + x] = (v[2 * (y * n + (x + 1) % n)] - v[2 * (y * n + (x + n - 1) % n)]) / 2
        + (v[2 * (((y + 1) % n) * n + x) + 1] - v[2 * (((y + n - 1) % n) * n + x) + 1]) / 2
    }
  }
  return d
}
