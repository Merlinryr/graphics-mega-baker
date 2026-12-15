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

/** Encodes image bytes (PNG by default); keep alpha at 255 for data textures, since a canvas premultiplies it. */
export async function pngBytes(p: Pixels, type: 'image/png' | 'image/jpeg' = 'image/png') {
  const c = new OffscreenCanvas(p.width, p.height)
  c.getContext('2d')!.putImageData(new ImageData(p.data as ImageDataArray, p.width, p.height), 0, 0)
  return new Uint8Array(await (await c.convertToBlob({ type, quality: 0.92 })).arrayBuffer())
}

/** Decodes encoded image bytes (PNG, JPEG, WebP) into pixels, without colour-space conversion. */
export async function decodePixels(bytes: Uint8Array, type: string): Promise<Pixels> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  const c = new OffscreenCanvas(bmp.width, bmp.height)
  const g = c.getContext('2d')!
  g.drawImage(bmp, 0, 0)
  bmp.close()
  return g.getImageData(0, 0, c.width, c.height)
}

/** Packs up to 4 float planes in [0, 1] into opaque RGBA8; missing planes repeat the first (grayscale). */
export function planes(width: number, height: number, ...ch: ArrayLike<number>[]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round((ch[c] ?? ch[0])[i] * 255)
    data[i * 4 + 3] = ch[3] ? Math.round(ch[3][i] * 255) : 255
  }
  return { data, width, height }
}
