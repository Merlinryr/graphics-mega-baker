/** RGBA8 pixels; structurally an ImageData, so it also works in tests. */
export interface Pixels { data: Uint8ClampedArray, width: number, height: number }

export type Channel = 'rgb' | 'r' | 'g' | 'b' | 'a'

const make = (width: number, height: number): Pixels => ({ data: new Uint8ClampedArray(width * height * 4), width, height })

/** One channel as grayscale, or RGB with alpha forced opaque. */
export function channel(p: Pixels, c: Channel): Pixels {
  if (c === 'rgb') return p
  const out = make(p.width, p.height)
  const k = 'rgba'.indexOf(c)
  for (let i = 0; i < p.data.length; i += 4) {
    out.data[i] = out.data[i + 1] = out.data[i + 2] = p.data[i + k]
    out.data[i + 3] = 255
  }
  return out
}

/** Absolute RGB error amplified ×`gain` as a heatmap, plus PSNR over RGB (Infinity when identical). */
export function diff(a: Pixels, b: Pixels, gain = 8): { image: Pixels, psnr: number } {
  if (a.width !== b.width || a.height !== b.height) throw new Error('size mismatch')
  const image = make(a.width, a.height)
  let se = 0
  for (let i = 0; i < a.data.length; i += 4) {
    let m = 0
    for (let c = 0; c < 3; c++) {
      const d = a.data[i + c] - b.data[i + c]
      se += d * d
      m = Math.max(m, Math.abs(d))
    }
    const v = Math.min(255, m * gain)
    image.data[i] = v
    image.data[i + 1] = v * 0.6
    image.data[i + 2] = 0
    image.data[i + 3] = 255
  }
  const mse = se / (a.width * a.height * 3)
  return { image, psnr: mse ? 10 * Math.log10(255 ** 2 / mse) : Infinity }
}

/** Decodes an image URL into pixels, resampled to `width`×`height` when given. */
export async function urlPixels(url: string, width?: number, height?: number): Promise<Pixels> {
  const bmp = await createImageBitmap(await (await fetch(url)).blob())
  const c = new OffscreenCanvas(width ?? bmp.width, height ?? bmp.height)
  const g = c.getContext('2d')!
  g.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  return g.getImageData(0, 0, c.width, c.height)
}
