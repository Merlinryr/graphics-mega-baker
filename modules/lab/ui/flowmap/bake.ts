import { planes, pngBytes } from '../../../../src/utils/pixels'
import type { WebModule } from '../../../../src/utils/webModules'
import { seamRatio } from '../seam'
import { curl, divergence, potential } from './flow'

export default {
  info: {
    id: 'flowmap',
    inputs: [],
    outputs: ['png', 'bin'],
    live: true,
    options: {
      properties: {
        size: { description: 'Tile side in pixels.', type: 'integer', enum: [128, 256, 512, 1024], default: 512 },
        cells: { description: 'Noise lattice cells across the tile at the first octave: the number of large eddies per side.', type: 'integer', minimum: 1, maximum: 32, default: 4 },
        octaves: { description: 'Noise octaves (each doubles the frequency, halves the amplitude): small swirls riding big ones.', type: 'integer', minimum: 1, maximum: 6, default: 3 },
        seed: { description: 'Noise seed; same seed, same flow.', type: 'integer', minimum: 0, maximum: 9999, default: 1 },
      },
    },
  },

  // CPU: one 2D noise field and its finite differences, milliseconds even at 1024²
  async run({ options: o, step, log }) {
    const n = o.size as number
    const t0 = performance.now()
    const v = curl(potential(n, o.cells, o.octaves, o.seed), n)
    let peak = 0
    for (let i = 0; i < n * n; i++) peak = Math.max(peak, Math.hypot(v[2 * i], v[2 * i + 1]))
    if (!peak) throw new Error('the flow is empty')
    const enc = (c: number) => Float32Array.from({ length: n * n }, (_, i) => v[2 * i + c] / peak * 0.5 + 0.5)
    const [r, g] = [enc(0), enc(1)]
    // what a runtime sees: divergence of the decoded 8-bit field, relative to the mean speed
    const q = Float32Array.from(v, (_, i) => (Math.round((i % 2 ? g : r)[i >> 1] * 255) / 255 - 0.5) * 2)
    let [div, speed] = [0, 0]
    divergence(q, n).forEach(d => div += Math.abs(d))
    q.forEach(x => speed += Math.abs(x))
    const seam = Math.max(seamRatio(n, 2, (x, y) => r[y * n + x]), seamRatio(n, 2, (x, y) => g[y * n + x]))
    const ms = performance.now() - t0
    log(`${n}² flow in ${ms.toFixed(0)} ms · 8-bit divergence ${(div / speed * 100).toFixed(2)}% of speed · seam ${seam.toFixed(2)}`)
    await step(1)
    return {
      data: { png: 'flowmap.png', bin: 'flowmap.rg32f.bin', size: n, cells: o.cells, octaves: o.octaves, peak_px: +peak.toFixed(5), divergence_8bit: +(div / speed).toFixed(5), seam_ratio: +seam.toFixed(3), ms: Math.round(ms), layout: 'RG = flow direction × 0.5 + 0.5 (R +x, G +y rows down), |v| ≤ 1 at the fastest texel; bin = raw RG32F per texel, per-texel units' },
      files: { 'flowmap.png': await pngBytes(planes(n, n, r, g, new Float32Array(n * n))), 'flowmap.rg32f.bin': new Uint8Array(v.buffer) },
    }
  },
} satisfies WebModule
