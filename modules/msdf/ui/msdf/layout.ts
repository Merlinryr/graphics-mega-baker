type Bounds = { left: number, bottom: number, right: number, top: number }
export interface MsdfFont {
  atlas: { type: 'sdf' | 'psdf' | 'msdf' | 'mtsdf', distanceRange: number, size: number, width: number, height: number, yOrigin: 'bottom' | 'top' }
  metrics: { lineHeight: number, ascender: number, descender: number }
  glyphs: { unicode: number, advance: number, planeBounds?: Bounds, atlasBounds?: Bounds }[]
  kerning: { unicode1: number, unicode2: number, advance: number }[]
}

/** Text → one quad per visible glyph: `[x0, y0, x1, y1]` in em (y down, origin top-left) then `[u0, v0, u1, v1]`. */
export function layout(font: MsdfFont, text: string) {
  const glyphs = new Map(font.glyphs.map(g => [g.unicode, g]))
  const kern = new Map(font.kerning.map(k => [`${k.unicode1},${k.unicode2}`, k.advance]))
  const { width: W, height: H, yOrigin } = font.atlas
  const v = (y: number) => yOrigin === 'bottom' ? 1 - y / H : y / H
  const quads: number[] = []
  let width = 0
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    const base = font.metrics.ascender + i * font.metrics.lineHeight
    let x = 0
    let prev: number | undefined
    for (const ch of line) {
      const g = glyphs.get(ch.codePointAt(0)!) ?? glyphs.get(63)
      if (!g) continue
      x += prev === undefined ? 0 : kern.get(`${prev},${g.unicode}`) ?? 0
      const p = g.planeBounds
      const a = g.atlasBounds
      if (p && a) quads.push(x + p.left, base - p.top, x + p.right, base - p.bottom, a.left / W, v(a.top), a.right / W, v(a.bottom))
      x += g.advance
      prev = g.unicode
    }
    width = Math.max(width, x)
  })
  const height = font.metrics.ascender - font.metrics.descender + (lines.length - 1) * font.metrics.lineHeight
  return { quads: new Float32Array(quads), count: quads.length / 8, width, height }
}
