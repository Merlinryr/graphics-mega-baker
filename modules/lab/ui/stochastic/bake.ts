import { convertFileSrc } from '@tauri-apps/api/core'
import { planes, pngBytes, urlPixels } from '../../../../src/utils/pixels'
import type { WebModule } from '../../../../src/utils/webModules'
import { gaussianize, MU, SIGMA, tile } from './stochastic'

const plane = (v: Float32Array, c: number) => v.filter((_, i) => i % 3 === c)

export default {
  info: {
    id: 'stochastic',
    inputs: ['png', 'jpg', 'jpeg', 'webp'],
    outputs: ['png'],
    options: {
      properties: {
        lut: { description: 'Inverse-histogram LUT width; 256 matches 8-bit inputs.', type: 'integer', enum: [64, 128, 256, 512, 1024], default: 256 },
        decorrelate: { description: 'Gaussianise in the PCA basis of the colours (Heitz & Neyret §1.5): fewer false colours on strongly tinted inputs; the runtime then applies the inverse basis.', type: 'boolean', default: true },
      },
    },
  },

  // CPU: a sort per channel, the rest is per-pixel arithmetic
  async run({ input, options: o, step, log }) {
    const src = await urlPixels(convertFileSrc(input))
    if (src.width * src.height > 2048 * 2048) throw new Error(`${src.width}×${src.height} is past 2048²: downsize the exemplar`)
    const t0 = performance.now()
    const g = gaussianize(src, o.lut, o.decorrelate)
    await step(0.7)
    const n = src.width * src.height
    // histogram check on a 2×2 stochastic tiling: KS distance of the worst channel
    const out = tile(g, src.width * 2, src.height * 2, 2)
    let ks = 0
    for (let c = 0; c < 3; c++) {
      const h = new Float64Array(512)
      for (let i = 0; i < n; i++) h[src.data[i * 4 + c]] += 1 / n
      for (let i = 0; i < 4 * n; i++) h[256 + out.data[i * 4 + c]] += 1 / (4 * n)
      for (let k = 0, a = 0, b = 0; k < 256; k++) ks = Math.max(ks, Math.abs((a += h[k]) - (b += h[256 + k])))
    }
    const ms = performance.now() - t0
    log(`${src.width}×${src.height} Gaussianised in ${ms.toFixed(0)} ms · LUT ${o.lut} · histogram KS ${ks.toFixed(3)} on a 2×2 stochastic tiling`)
    await step(1)
    return {
      data: {
        t: 'stochastic_t.png', lut: 'stochastic_lut.png', width: src.width, height: src.height, lut_width: o.lut, decorrelate: o.decorrelate, mu: MU, sigma: SIGMA,
        basis: g.basis.map(v => +v.toFixed(6)), min: g.min.map(v => +v.toFixed(6)), extent: g.extent.map(v => +v.toFixed(6)), histogram_ks: +ks.toFixed(4), ms: Math.round(ms),
        layout: 'T: Gaussian per channel (mean mu, std sigma), sample with linear filtering + repeat. LUT: width × 1, channel c at u = G_c. colour = basisᵀ · (LUT · extent + min); basis rows are the axes',
      },
      files: {
        'stochastic_t.png': await pngBytes(planes(src.width, src.height, plane(g.t, 0), plane(g.t, 1), plane(g.t, 2))),
        'stochastic_lut.png': await pngBytes(planes(o.lut, 1, plane(g.lut, 0), plane(g.lut, 1), plane(g.lut, 2))),
      },
    }
  },
} satisfies WebModule
