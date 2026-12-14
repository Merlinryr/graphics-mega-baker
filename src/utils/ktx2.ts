import type { CompressedTexture } from 'three'
import type { Pixels } from './pixels'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'

let loader: KTX2Loader | undefined
const MAX = 256

/** Every mip level, each split into its layers, transcoded to RGBA8; undefined for non-RGBA8 formats. */
export async function ktx2Levels(bytes: Uint8Array): Promise<Pixels[][] | undefined> {
  if (!loader) {
    loader = new KTX2Loader()
    // No GPU formats enabled: Basis transcodes to RGBA32, which a canvas can draw.
    loader.workerConfig = { astcSupported: false, astcHDRSupported: false, etc1Supported: false, etc2Supported: false, dxtSupported: false, bptcSupported: false, pvrtcSupported: false }
  }
  const buf = bytes.slice().buffer
  const tex = await new Promise<CompressedTexture>((resolve, reject) => loader!.parse(buf, t => resolve(t as CompressedTexture), reject))
  try {
    const mips = tex.mipmaps as { data: ArrayBufferView, width: number, height: number }[]
    return mips.map(({ data, width, height }) => {
      const size = width * height * 4
      if (data.byteLength % size) throw new Error('not RGBA8')
      return Array.from({ length: data.byteLength / size }, (_, l) => ({
        width,
        height,
        data: new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset + l * size, size).slice(),
      }))
    })
  }
  catch { return undefined }
  finally { tex.dispose() }
}

/** A PNG blob at most 256 px from the smallest mip that is still large enough, or undefined for non-RGBA8 formats. */
export async function ktx2Thumbnail(bytes: Uint8Array) {
  const levels = await ktx2Levels(bytes)
  const mip = levels && ([...levels].reverse().find(([m]) => m.width >= MAX || m.height >= MAX) ?? levels[0])?.[0]
  if (!mip) return
  const canvas = new OffscreenCanvas(mip.width, mip.height)
  canvas.getContext('2d')!.putImageData(new ImageData(mip.data as ImageDataArray, mip.width, mip.height), 0, 0)
  const k = Math.min(1, MAX / Math.max(mip.width, mip.height))
  const thumb = new OffscreenCanvas(Math.max(1, Math.round(mip.width * k)), Math.max(1, Math.round(mip.height * k)))
  thumb.getContext('2d')!.drawImage(canvas, 0, 0, thumb.width, thumb.height)
  return thumb.convertToBlob()
}
