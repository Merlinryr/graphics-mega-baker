import { describe, expect, it } from 'vitest'
import { channel, diff, type Pixels } from './pixels'

const px = (...rgba: number[]): Pixels => ({ data: new Uint8ClampedArray(rgba), width: rgba.length / 4, height: 1 })

describe('pixels', () => {
  it('isolates a channel as opaque gray', () => {
    expect([...channel(px(10, 20, 30, 40), 'g').data]).toEqual([20, 20, 20, 255])
  })
  it('scores identical images as lossless and errors by PSNR', () => {
    expect(diff(px(1, 2, 3, 255), px(1, 2, 3, 255)).psnr).toBe(Infinity)
    const { image, psnr } = diff(px(0, 0, 0, 255), px(255, 0, 0, 255))
    expect(psnr).toBeCloseTo(10 * Math.log10(3), 5)
    expect(image.data[0]).toBe(255)
  })
})
