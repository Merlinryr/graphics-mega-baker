/** Small seeded PRNG (mulberry32), so a seed always bakes the same texture. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Void-and-cluster (Ulichney 1993) on an n×n torus. Yields progress in [0, 1] after every O(n²) step so the caller
 * can slice it across frames by time; returns the rank of every pixel (a permutation of 0..n²-1).
 */
export function* voidAndCluster(n: number, sigma: number, seed: number): Generator<number, Uint32Array> {
  const N = n * n
  // toroidal Gaussian, indexed by wrapped offset, so an energy update is one add per pixel
  const g = new Float32Array(N)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = Math.min(x, n - x)
      const dy = Math.min(y, n - y)
      g[y * n + x] = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma))
    }
  }
  const splat = (e: Float32Array, i: number, s: number) => {
    const px = i % n
    const py = (i / n) | 0
    for (let y = 0; y < n; y++) {
      const row = ((y - py + n) % n) * n
      for (let x = 0; x < n; x++) e[y * n + x] += s * g[row + ((x - px + n) % n)]
    }
  }
  const pick = (e: Float32Array, bits: Uint8Array, want: number, max: boolean) => {
    let best = -1
    let v = max ? -Infinity : Infinity
    for (let i = 0; i < N; i++) {
      if (bits[i] !== want) continue
      if (max ? e[i] > v : e[i] < v) { v = e[i]; best = i }
    }
    return best
  }

  // 1. random initial pattern, ~10% ones, relaxed until the tightest cluster is the largest void
  const r = rng(seed)
  const proto = new Uint8Array(N)
  const ones = Math.max(1, Math.round(N * 0.1))
  for (let k = 0; k < ones;) {
    const i = Math.floor(r() * N)
    if (!proto[i]) { proto[i] = 1; k++ }
  }
  const e = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    if (proto[i]) splat(e, i, 1)
    yield 0
  }
  for (let guard = 0; guard < N; guard++) {
    const c = pick(e, proto, 1, true)
    proto[c] = 0
    splat(e, c, -1)
    const v = pick(e, proto, 0, false)
    proto[v] = 1
    splat(e, v, 1)
    if (v === c) break
    yield 0
  }

  const rank = new Uint32Array(N)
  const progress = (k: number) => k / N
  // 2. rank the initial ones by repeatedly removing the tightest cluster
  const bits = proto.slice()
  const e1 = e.slice()
  for (let k = ones - 1; k >= 0; k--) {
    const c = pick(e1, bits, 1, true)
    bits[c] = 0
    splat(e1, c, -1)
    rank[c] = k
    yield progress(ones - k)
  }
  // 3. fill the largest voids up to half
  bits.set(proto)
  e1.set(e)
  let k = ones
  for (; k < N / 2; k++) {
    const v = pick(e1, bits, 0, false)
    bits[v] = 1
    splat(e1, v, 1)
    rank[v] = k
    yield progress(k)
  }
  // 4. past half, the zeros are the minority: fill their tightest clusters, using the energy of the zeros
  // energy of the zeros = total kernel weight − energy of the ones, no re-splat
  const total = g.reduce((a, b) => a + b, 0)
  for (let i = 0; i < N; i++) e1[i] = total - e1[i]
  for (; k < N; k++) {
    const c = pick(e1, bits, 0, true)
    bits[c] = 1
    splat(e1, c, -1)
    rank[c] = k
    yield progress(k)
  }
  return rank
}

/** Centred log power spectrum (n×n, 0..1) and its radial average (n/2 bins), via a separable DFT. */
export function spectrum(values: ArrayLike<number>, n: number) {
  const N = n * n
  let mean = 0
  for (let i = 0; i < N; i++) mean += values[i] / N
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let i = 0; i < N; i++) re[i] = values[i] - mean
  const cos = Float64Array.from({ length: n }, (_, i) => Math.cos((2 * Math.PI * i) / n))
  const sin = Float64Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * i) / n))
  const pass = (stride: number, step: number) => {
    const r = new Float64Array(n)
    const m = new Float64Array(n)
    for (let line = 0; line < n; line++) {
      const base = line * stride
      for (let f = 0; f < n; f++) {
        let a = 0
        let b = 0
        for (let x = 0; x < n; x++) {
          const j = base + x * step
          const w = (f * x) % n
          a += re[j] * cos[w] + im[j] * sin[w]
          b += im[j] * cos[w] - re[j] * sin[w]
        }
        r[f] = a
        m[f] = b
      }
      for (let f = 0; f < n; f++) { re[base + f * step] = r[f]; im[base + f * step] = m[f] }
    }
  }
  pass(n, 1) // rows
  pass(1, n) // columns
  const power = new Float64Array(N)
  let peak = 0
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = ((y + n / 2) % n) * n + ((x + n / 2) % n) // centre DC
      power[y * n + x] = Math.log1p(re[i] ** 2 + im[i] ** 2)
      peak = Math.max(peak, power[y * n + x])
    }
  }
  const radial = new Float64Array(n / 2)
  const count = new Float64Array(n / 2)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const b = Math.floor(Math.hypot(x - n / 2, y - n / 2))
      if (b < n / 2) { radial[b] += power[y * n + x]; count[b]++ }
    }
  }
  return { image: power.map(p => p / (peak || 1)), radial: Array.from(radial, (v, i) => v / (count[i] || 1) / (peak || 1)) }
}
