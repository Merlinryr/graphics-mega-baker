/** Jump distances: half the next power of two down to 1, then one more 1 (JFA+1). */
export function jfaSteps(w: number, h: number) {
  const steps: number[] = []
  for (let k = 2 ** Math.ceil(Math.log2(Math.max(w, h, 2))) / 2; k >= 1; k /= 2) steps.push(k)
  return [...steps, 1]
}

/**
 * Checks flooded seeds (xy nearest inside, zw nearest outside, per pixel) against brute force
 * on a deterministic sample. Only boundary pixels can be nearest, so brute force stays cheap.
 */
export function nearestError(mask: ArrayLike<number>, seeds: Float32Array, w: number, h: number, samples = 512, budget = 2e6) {
  const at = (x: number, y: number) => mask[y * w + x] > 0.5
  const edge: [number[], number[]] = [[], []] // [outside, inside] boundary pixels, flat x,y
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = at(x, y)
      if ((x > 0 && at(x - 1, y) !== c) || (x < w - 1 && at(x + 1, y) !== c) || (y > 0 && at(x, y - 1) !== c) || (y < h - 1 && at(x, y + 1) !== c))
        edge[+c].push(x, y)
    }
  }
  // keep brute force under ~2M distance checks (a few ms) however noisy the mask
  samples = Math.min(samples, Math.max(16, Math.floor(budget / Math.max(1, (edge[0].length + edge[1].length) / 4))))
  let max = 0
  let sum = 0
  let n = 0
  const stride = Math.max(1, Math.floor((w * h) / samples))
  for (let i = 0; i < w * h; i += stride) {
    const x = i % w
    const y = (i / w) | 0
    const c = at(x, y)
    const other = edge[+!c]
    if (!other.length) continue
    let best = Infinity
    for (let j = 0; j < other.length; j += 2) best = Math.min(best, (other[j] - x) ** 2 + (other[j + 1] - y) ** 2)
    const s = c ? 2 : 0
    const got = Math.hypot(seeds[i * 4 + s] - x, seeds[i * 4 + s + 1] - y)
    const e = Math.abs(got - Math.sqrt(best))
    max = Math.max(max, e)
    sum += e
    n++
  }
  return { max, mean: n ? sum / n : 0, samples: n }
}
