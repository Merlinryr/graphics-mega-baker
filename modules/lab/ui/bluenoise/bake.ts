import { planes, pngBytes } from '../../../../src/utils/pixels'
import type { WebModule } from '../../../../src/utils/webModules'
import { spectrum, voidAndCluster } from './vnc'

export default {
  info: {
    id: 'bluenoise',
    inputs: [],
    outputs: ['png'],
    options: {
      properties: {
        size: { description: 'Tile side. 64 is the usual dither tile; 128 takes a few seconds.', type: 'integer', minimum: 16, maximum: 128, multipleOf: 16, default: 64 },
        sigma: { description: 'Gaussian energy radius in pixels: higher pushes energy further from low frequencies but clumps less evenly.', type: 'number', minimum: 0.8, maximum: 3, default: 1.9 },
        seed: { description: 'Random seed; same seed, same tile.', type: 'integer', minimum: 0, maximum: 9999, default: 1 },
        frames: { description: 'Extra tiles for temporal dithering, each the base tile shifted by an R2 sequence offset; 1 writes only the base tile.', type: 'integer', minimum: 1, maximum: 64, default: 1 },
      },
    },
  },

  // CPU, sliced every ~6 ms so the UI keeps its frame budget while ranking
  async run({ options: o, step, log }) {
    const n = o.size as number
    const t0 = performance.now()
    const it = voidAndCluster(n, o.sigma, o.seed)
    let r = it.next()
    let slice = performance.now()
    while (!r.done) {
      if (performance.now() - slice > 6) {
        await step(r.value * 0.95)
        slice = performance.now()
      }
      r = it.next()
    }
    const rank = r.value
    const ms = performance.now() - t0
    const N = n * n
    const v = Float32Array.from(rank, k => (k + 0.5) / N)
    const { radial } = spectrum(v, n)
    const low = radial.slice(1, Math.max(2, n / 16)).reduce((a, b) => a + b, 0) / Math.max(1, n / 16 - 1)
    const high = radial.slice(n / 4).reduce((a, b) => a + b, 0) / (n / 4)
    log(`ranked ${N} px in ${ms.toFixed(0)} ms, low/high band ratio ${(low / high).toFixed(3)}`)

    const files: Record<string, Uint8Array> = { 'bluenoise.png': await pngBytes(planes(n, n, v)) }
    // shifting by the R2 low-discrepancy offset keeps each frame blue while decorrelating it from the last
    for (let f = 1; f < o.frames; f++) {
      const ox = Math.floor(n * ((f * 0.7548776662) % 1))
      const oy = Math.floor(n * ((f * 0.5698402910) % 1))
      const s = new Float32Array(N)
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) s[y * n + x] = v[((y + oy) % n) * n + ((x + ox) % n)]
      files[`bluenoise_${String(f).padStart(2, '0')}.png`] = await pngBytes(planes(n, n, s))
    }
    await step(1)
    return { data: { png: 'bluenoise.png', size: n, ms: Math.round(ms), frames: o.frames, low_high_ratio: +(low / high).toFixed(4), radial: radial.map(x => +x.toFixed(4)) }, files }
  },
} satisfies WebModule
