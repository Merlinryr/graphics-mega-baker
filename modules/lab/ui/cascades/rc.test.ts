import { describe, expect, it } from 'vitest'
import { cascadesCpu, levels, reach, referenceError, rgbe, sceneOf } from './rc'

// w×h scene: `light` and `wall` rects [x0, y0, x1, y1) in pixels
function scene(w: number, h: number, light: number[], wall?: number[]) {
  const data = new Uint8ClampedArray(w * h * 4)
  const inRect = (x: number, y: number, r?: number[]) => !!r && x >= r[0] && y >= r[1] && x < r[2] && y < r[3]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (inRect(x, y, light)) data.set([255, 200, 140, 255], (y * w + x) * 4)
      else if (inRect(x, y, wall)) data.set([0, 0, 0, 255], (y * w + x) * 4)
    }
  }
  return sceneOf({ data, width: w, height: h }, 4)
}

describe('cascades', () => {
  it('chains intervals end to end and grows rays 4× per cascade', () => {
    expect([0, 1, 2, 3].map(i => reach(i, 2))).toEqual([0, 2, 10, 42])
    const L = levels(64, 64, { cascades: 0, spacing: 1, rays: 4 })
    expect(L.length).toBe(4) // reach(3, 4) = 84 < diagonal 90.5 ≤ reach(4, 4)
    L.forEach((l, i) => {
      expect(l.n).toBe(4 * 4 ** i)
      if (i) expect(l.a).toBe(L[i - 1].b)
      expect(l.up).toEqual(L[i + 1]?.grid ?? l.up)
    })
  })

  it('matches a brute-force reference within 6% (V1)', () => {
    const w = 32
    const c = scene(w, w, [6, 13, 10, 18], [18, 6, 20, 26])
    const rgb = cascadesCpu(c, w, w, { cascades: 0, spacing: 1, rays: 4 })
    const err = referenceError(c, w, w, rgb, 256, 2048, 0.25)
    expect(err).toBeLessThan(0.06) // measured 4.2%
  })

  it('falls off without ringing at cascade boundaries (V2)', () => {
    const w = 64
    const c = scene(w, w, [30, 30, 34, 34])
    const rgb = cascadesCpu(c, w, w, { cascades: 0, spacing: 1, rays: 4 })
    const row = Array.from({ length: 28 }, (_, i) => rgb[(32 * w + 35 + i) * 4])
    const worst = Math.max(...row.slice(1).map((v, i) => v / row[i] - 1))
    expect(worst).toBeLessThan(0.02)
  })

  it('writes RGBE that decodes back within 1%', () => {
    const v = [0.37, 2.5, 0.01, 1]
    const b = rgbe(1, 1, Float32Array.from(v))
    const p = b.subarray(b.length - 4)
    const dec = [0, 1, 2].map(k => (p[k] + 0.5) / 256 * 2 ** (p[3] - 128))
    expect(new TextDecoder().decode(b.subarray(0, 10))).toBe('#?RADIANCE')
    expect(Math.abs(dec[1] - 2.5) / 2.5).toBeLessThan(0.01)
    expect(Math.abs(dec[0] - 0.37) / 0.37).toBeLessThan(0.01)
  })
})
