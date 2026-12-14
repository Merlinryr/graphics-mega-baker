import { expect, it } from 'vitest'
import { layout, type MsdfFont } from './layout'

const font: MsdfFont = {
  atlas: { type: 'msdf', distanceRange: 4, size: 32, width: 100, height: 50, yOrigin: 'bottom' },
  metrics: { lineHeight: 1.2, ascender: 0.9, descender: -0.2 },
  glyphs: [
    { unicode: 32, advance: 0.25 },
    { unicode: 65, advance: 0.6, planeBounds: { left: 0, bottom: 0, right: 0.6, top: 0.7 }, atlasBounds: { left: 10, bottom: 0, right: 30, top: 25 } },
    { unicode: 86, advance: 0.6, planeBounds: { left: 0, bottom: 0, right: 0.6, top: 0.7 }, atlasBounds: { left: 30, bottom: 0, right: 50, top: 25 } },
  ],
  kerning: [{ unicode1: 65, unicode2: 86, advance: -0.1 }],
}

it('places glyphs with kerning, spaces and lines', () => {
  const l = layout(font, 'AV A\nA')
  expect(l.count).toBe(4)
  expect([...l.quads.slice(0, 8)].map(v => +v.toFixed(3))).toEqual([0, 0.2, 0.6, 0.9, 0.1, 0.5, 0.3, 1])
  expect(l.quads[8]).toBeCloseTo(0.5) // V kerned left
  expect(l.quads[16]).toBeCloseTo(1.35) // after the space
  expect(l.quads[25]).toBeCloseTo(1.4) // second line top
  expect(l.width).toBeCloseTo(1.95)
  expect(l.height).toBeCloseTo(2.3)
})
