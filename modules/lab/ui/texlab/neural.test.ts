import { expect, it } from 'vitest'
import { finish } from '../../../../src/utils/bvh'
import { diff, planes } from '../../../../src/utils/pixels'
import { decodeCpu, neuralBytes, train } from './neural'

const n = 64
const g = (f: (x: number, y: number) => number) => Float32Array.from({ length: n * n }, (_, i) => f(i % n / n, Math.floor(i / n) / n))
const src = planes(n, n, g((x, y) => x), g((x, y) => 0.5 + 0.4 * Math.sin(6 * y)), g((x, y) => x * y))

it('fits a smooth texture from an 8-bit latent at 1/4 resolution', () => {
  const o = { cell: 4, ch: 4, steps: 800, batch: 512, seed: 1 }
  const m = finish(train(src, o))
  const { psnr } = diff(src, decodeCpu(m))
  expect(psnr).toBeGreaterThan(32)
  expect(m.latent.length).toBe(17 * 17 * 4)
  expect(neuralBytes(m)).toBeLessThan(n * n) // under 1 byte per texel
  expect(decodeCpu(finish(train(src, o))).data).toEqual(decodeCpu(m).data) // seeded: same bytes every bake
})
