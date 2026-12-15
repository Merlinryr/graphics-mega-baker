import type { Document, Material, Primitive } from '@gltf-transform/core'
import { decodePixels, type Pixels, pngBytes } from '../../../../src/utils/pixels'
import type { WebCtx } from '../../../../src/utils/webModules'

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)
const LUT = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255))

/** Bilinear sample of a res×res, 3-channel float image at uv (clamped). */
function bilinear(img: Float32Array, res: number, u: number, v: number, out: number[]) {
  const x = Math.min(res - 1, Math.max(0, u * res - 0.5))
  const y = Math.min(res - 1, Math.max(0, v * res - 0.5))
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const x1 = Math.min(res - 1, x0 + 1)
  const y1 = Math.min(res - 1, y0 + 1)
  const fx = x - x0
  const fy = y - y0
  for (let c = 0; c < 3; c++) {
    const a = img[(y0 * res + x0) * 3 + c] * (1 - fx) + img[(y0 * res + x1) * 3 + c] * fx
    const b = img[(y1 * res + x0) * 3 + c] * (1 - fx) + img[(y1 * res + x1) * 3 + c] * fx
    out[c] = a * (1 - fy) + b * fy
  }
}

/**
 * Lighting baked into base colour: each material's albedo × the lightmap's E/π, written as a new base-colour texture on
 * an unlit material (KHR_materials_unlit), so the GLB looks lit in any glTF viewer with no lightmap support.
 * When the lightmap lives on TEXCOORD_0 (the texture's own UVs), the output keeps the albedo texture's full resolution.
 * `irr` is the dilated res×res E/π image (linear rgb); `texel` maps a lightmap texel to its item's interpolated TEXCOORD_0.
 */
export async function bakeLit(doc: Document, prims: Primitive[], irr: Float32Array, res: number, onUv0: boolean, texel: { index: Int32Array, attr: Float32Array }, exposure: number, step: WebCtx['step']) {
  const { KHRMaterialsUnlit } = await import('@gltf-transform/extensions')
  const unlit = doc.createExtension(KHRMaterialsUnlit)
  const materials = [...new Set(prims.map(p => p.getMaterial()).filter((m): m is Material => !!m))]
  const s = [0, 0, 0]
  for (const [mi, m] of materials.entries()) {
    const tex = m.getBaseColorTexture()
    const factor = m.getBaseColorFactor()
    let albedo: Pixels | undefined
    if (tex?.getImage()) albedo = await decodePixels(tex.getImage()!, tex.getMimeType() || 'image/png')
    // on TEXCOORD_0 the output follows the albedo texture's pixels; otherwise the lightmap atlas on TEXCOORD_1
    const sameUv = onUv0 && (m.getBaseColorTextureInfo()?.getTexCoord() ?? 0) === 0
    const w = sameUv && albedo ? albedo.width : res
    const h = sameUv && albedo ? albedo.height : res
    const out = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4
        bilinear(irr, res, (x + 0.5) / w, (y + 0.5) / h, s)
        // albedo UV: this pixel's own on TEXCOORD_0, else the texel's interpolated TEXCOORD_0 (gutter texels fall back to the factor)
        const it = sameUv ? -1 : texel.index[y * res + x]
        const u = sameUv ? (x + 0.5) / w : it >= 0 && texel.attr.length ? texel.attr[it * 2] : Number.NaN
        const v = sameUv ? (y + 0.5) / h : it >= 0 && texel.attr.length ? texel.attr[it * 2 + 1] : Number.NaN
        const a = albedo && !Number.isNaN(u) ? albedo.data : undefined
        const wrap = (t: number) => t - Math.floor(t) // texture UVs may tile
        const ai = a ? (Math.min(albedo!.height - 1, Math.floor(wrap(v) * albedo!.height)) * albedo!.width + Math.min(albedo!.width - 1, Math.floor(wrap(u) * albedo!.width))) * 4 : 0
        for (let c = 0; c < 3; c++) {
          const base = (a ? LUT[a[ai + c]] : 1) * factor[c]
          out[o + c] = 255 * toSrgb(Math.min(1, base * s[c] * exposure))
        }
        out[o + 3] = a ? a[ai + 3] : 255
      }
      if (y % 64 === 0) await step(0.985 + 0.01 * ((mi + y / h) / materials.length))
    }
    const jpeg = tex?.getMimeType() === 'image/jpeg' && !albedo?.data.some((v, i) => i % 4 === 3 && v < 255)
    const baked = doc.createTexture(`${m.getName() || 'material'}_lit`).setImage(await pngBytes({ data: out, width: w, height: h }, jpeg ? 'image/jpeg' : 'image/png')).setMimeType(jpeg ? 'image/jpeg' : 'image/png')
    m.setBaseColorTexture(baked).setBaseColorFactor([1, 1, 1, factor[3]])
    m.getBaseColorTextureInfo()!.setTexCoord(sameUv ? 0 : 1)
    // unlit ignores these; dropping them keeps the file small
    m.setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null)
    m.setExtension('KHR_materials_unlit', unlit.createUnlit())
  }
}
