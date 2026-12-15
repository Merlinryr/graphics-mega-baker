import type { Node } from '@gltf-transform/core'
import { Matrix3, Vector3 } from 'three'
import { buildBvh } from '../../../../src/utils/bvh'
import { loadGltf } from '../../../../src/utils/gltfIo'
import { dispatch, gpu, read, sliced, storage } from '../../../../src/utils/gpu'
import { planes, pngBytes } from '../../../../src/utils/pixels'
import type { WebModule } from '../../../../src/utils/webModules'
import { coneMap } from '../conemap/bake'
import { drive } from '../directional/bake'
import { bary, gather, type Part } from '../directional/scene'
import { dilate, rasterize } from '../lightbaker/raster'
import { idColor, toTangent, vertexCurvature } from './maps'
import { HIT, RAYS, REDUCE } from './trace'

const named = (re: RegExp) => (n: Node) => re.test(n.getName()) || re.test(n.getMesh()?.getName() ?? '')
const HIGH = /_high$/i
const LOW = /_low$/i
/** Channels of the combined map buffer, in order. */
const MAP = { normal: 3, height: 1, ao: 1, bent: 3, curvature: 1, thickness: 1, id: 3 }
const C = Object.values(MAP).reduce((a, b) => a + b)

/** World-space triangles of `parts` (first instances), with per-corner normal, TEXCOORD_0, tangent, curvature and part id. */
// shortcut: instanced high meshes bake their first instance only; curvature is in mesh units (node scale ignored)
function flatten(parts: Part[]) {
  const n = parts.reduce((s, p) => s + p.idx.length / 3, 0)
  const f = { pos: new Float32Array(n * 9), nor: new Float32Array(n * 9), uv: new Float32Array(n * 6), tan: new Float32Array(n * 12), curv: new Float32Array(n * 3), id: new Uint32Array(n) }
  const v = new Vector3()
  let t = 0
  parts.forEach((part, pi) => {
    const nm = new Matrix3().getNormalMatrix(part.m)
    const lin = new Matrix3().setFromMatrix4(part.m)
    const uv = part.prim.getAttribute('TEXCOORD_0')?.getArray() as Float32Array | undefined
    const k = vertexCurvature(part.pos, part.nor!, part.idx)
    for (let tri = 0; tri < part.idx.length / 3; tri++, t++) {
      f.id[t] = pi
      for (let c = 0; c < 3; c++) {
        const i = part.idx[tri * 3 + c]
        const o = t * 3 + c
        f.pos.set(v.fromArray(part.pos, i * 3).applyMatrix4(part.m).toArray(), o * 3)
        f.nor.set(v.fromArray(part.nor!, i * 3).applyMatrix3(nm).normalize().toArray(), o * 3)
        if (uv) f.uv.set([uv[i * 2], uv[i * 2 + 1]], o * 2)
        if (part.tan) f.tan.set([...v.fromArray(part.tan, i * 4).applyMatrix3(lin).toArray(), part.tan[i * 4 + 3]], o * 4)
        f.curv[o] = k[i]
      }
    }
  })
  return f
}

const plane = (all: Float32Array, at: number, c: number, map = (x: number) => x) => Float32Array.from({ length: all.length / C }, (_, i) => map(all[i * C + at + c]))

export default {
  info: {
    id: 'meshmaps',
    inputs: ['glb', 'gltf'],
    outputs: ['png', 'glb', 'bin', 'json'],
    options: {
      properties: {
        resolution: { description: 'Map side in texels.', type: 'integer', minimum: 64, maximum: 4096, default: 1024 },
        ray_distance: { description: 'How far the cage sits outside the low mesh, and half the search depth, in scene units. 0 = 2% of the high mesh diagonal.', type: 'number', minimum: 0, default: 0 },
        rays: { description: 'Hemisphere rays per texel for AO, bent normal and thickness.', type: 'integer', minimum: 0, maximum: 512, default: 64 },
        occlusion_distance: { description: 'AO and thickness ray length in scene units. 0 = 25% of the high mesh diagonal.', type: 'number', minimum: 0, default: 0 },
        padding: { description: 'Edge padding: texels grown past every UV chart border.', type: 'integer', minimum: 0, maximum: 32, default: 8 },
        cone_size: { description: 'Relaxed cone map side, from the height map. The bake is O(n⁴).', type: 'integer', minimum: 32, maximum: 256, default: 128 },
      },
    },
  },

  async run({ input, options: o, step, log }) {
    const { io, doc, fn } = await loadGltf(input)
    // no `*_high`/`*_low` naming: self-bake, the mesh is both (AO, bent normal, curvature, thickness, id; flat normal and height)
    const self = !doc.getRoot().listNodes().some(n => named(HIGH)(n) || named(LOW)(n))
    const isHi = self ? () => true : named(HIGH)
    const isLo = self ? () => true : named(LOW)
    if (self) log('no *_high / *_low meshes: baking the mesh onto itself')
    const hiParts = gather(doc, isHi).parts
    let lo = gather(doc, isLo).parts
    if (!hiParts.length || !lo.length) throw new Error('name the high-poly nodes (or meshes) `*_high` and the low-poly ones `*_low`, in one file.')
    if ([...hiParts, ...lo].some(p => !p.nor)) {
      await doc.transform(fn.normals({ overwrite: false }))
      lo = gather(doc, isLo).parts
      log('some meshes had no normals: generated smooth vertex normals')
    }
    for (const p of lo) if (!p.prim.getAttribute('TEXCOORD_0')) throw new Error(`low mesh "${p.name}" has no TEXCOORD_0 to bake into.`)
    // R4: the normal map is only right if the runtime rebuilds the same basis, so tangents are MikkTSpace
    const missing = lo.filter(p => !p.tan)
    if (missing.length) {
      const { generateTangents } = await import('mikktspace')
      for (const p of missing) {
        // unweld (one vertex per corner): mikktspace takes flat triangle lists
        for (const acc of p.prim.listAttributes()) {
          const src = acc.getArray()!
          const e = acc.getElementSize()
          const out = new (src.constructor as Float32ArrayConstructor)(p.idx.length * e)
          p.idx.forEach((v, i) => out.set(src.subarray(v * e, v * e + e), i * e))
          p.prim.swap(acc, doc.createAccessor().setType(acc.getType()).setNormalized(acc.getNormalized()).setArray(out).setBuffer(acc.getBuffer()))
        }
        p.prim.setIndices(null)
        const a = (k: string) => p.prim.getAttribute(k)!.getArray() as Float32Array
        const t = generateTangents(a('POSITION'), a('NORMAL'), a('TEXCOORD_0'))
        for (let i = 3; i < t.length; i += 4) t[i] *= -1 // as glTF-Transform's tangents(): mikktspace's w is flipped for glTF
        p.prim.setAttribute('TANGENT', doc.createAccessor().setType('VEC4').setArray(t).setBuffer(p.prim.getAttribute('POSITION')!.getBuffer()))
        fn.weldPrimitive(p.prim)
      }
      lo = gather(doc, isLo).parts
      log(`generated MikkTSpace tangents on ${missing.length} low primitive(s)`)
    }
    const hi = flatten(gather(doc, isHi).parts)
    const low = flatten(lo)
    await step(0.02)

    const lb = hi.pos.reduce((b, x, i) => (b[i % 3] = Math.min(b[i % 3], x), b[3 + i % 3] = Math.max(b[3 + i % 3], x), b), [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity])
    const diag = Math.hypot(lb[3] - lb[0], lb[4] - lb[1], lb[5] - lb[2])
    // self-bake: a hair-thin cage, so each texel finds its own surface, not an overlapping one (beard over chin)
    const dist = o.ray_distance || diag * (self ? 1e-4 : 0.02)
    const occ = o.occlusion_distance || diag * 0.25
    const res = o.resolution as number
    const bvh = await drive(buildBvh(hi.pos), step, 0.05)
    const r = await drive(rasterize(low.pos, low.nor, low.uv, res, low.tan, 4), step, 0.1)
    if (r.conflicts / Math.max(1, r.tri.length) > 0.01) log(`TEXCOORD_0 overlaps itself on ${(r.conflicts / r.tri.length * 100).toFixed(1)}% of texels: those texels keep the first triangle's detail`)

    const d = await gpu()
    const count = r.tri.length
    const rays = o.rays as number
    const batch = Math.min(count, Math.floor(2 ** 22 / Math.max(1, rays))) // ray values fit in 64 MiB
    const [nodes, tris, items, hit, vals, res8] = [storage(d, bvh.nodes), storage(d, bvh.tris), storage(d, r.items), storage(d, count * 32), storage(d, batch * Math.max(1, rays) * 16), storage(d, count * 32)]
    const bufs = [nodes, tris, items, hit, vals, res8]
    const u = (first: number, n: number, i0 = 0) => [first, n, dist, occ, rays, diag * 1e-5, i0, 0]
    const grid = (n: number) => [Math.min(n, 512), Math.ceil(n / 512)] as const
    let ms = 0
    let hits: Float32Array
    try {
      ms += await sliced(count, 2 ** 14, (s, n) => dispatch(d, HIT, u(s, n), [nodes, tris, items, hit], ...grid(n)), p => step(0.1 + p * 0.05))
      for (let i0 = 0; i0 < count; i0 += batch) {
        const b = Math.min(batch, count - i0)
        const p = (x: number) => step(0.15 + ((i0 + x * b) / count) * 0.55)
        if (rays) ms += await sliced(b * rays, 2 ** 16, (s, n) => dispatch(d, RAYS, u(s, n, i0), [nodes, tris, hit, vals], ...grid(n)), p)
        ms += await sliced(b, 2 ** 14, (s, n) => dispatch(d, REDUCE, u(s, n, i0), [hit, vals, res8], ...grid(n)), async () => {})
      }
      hits = new Float32Array(await read(d, res8))
    }
    finally {
      bufs.forEach(b => b.destroy())
    }

    // CPU: interpolate the high normal, curvature and id at each hit and express directions in the low tangent frame
    const all = new Float32Array(res * res * C)
    const filled = new Uint8Array(res * res)
    let hMin = Infinity
    let hMax = -Infinity
    let kSum = 0
    let missed = 0
    const [p0, p1, p2, q, hn, t, n, b] = Array.from({ length: 8 }, () => new Vector3())
    const pixel = new Int32Array(count)
    r.index.forEach((k, px) => { if (k >= 0) pixel[k] = px })
    function* post() {
      for (let k = 0; k < count; k++) {
        const at = pixel[k] * C
        filled[pixel[k]] = 1
        n.fromArray(r.items, k * 8 + 4).normalize()
        t.fromArray(r.attr, k * 4).normalize()
        const w = Math.sign(r.attr[k * 4 + 3]) || 1
        if (hits[k * 8] < 0) {
          missed++
          all.set([0.5, 0.5, 1, Number.NaN, 1, 0.5, 0.5, 1, 0, 0, 0, 0, 0], at)
          continue
        }
        const th = hits[k * 8]
        const tri = bvh.order[hits[k * 8 + 1]]
        q.fromArray(r.items, k * 8).addScaledVector(n, dist - th)
        p0.fromArray(hi.pos, tri * 9)
        p1.fromArray(hi.pos, tri * 9 + 3)
        p2.fromArray(hi.pos, tri * 9 + 6)
        const [w0, w1, w2] = bary(q, p0, p1, p2) // shortcut: allocates per texel; inline it if 4096² posts get slow
        hn.fromArray(hi.nor, tri * 9).multiplyScalar(w0).addScaledVector(p1.fromArray(hi.nor, tri * 9 + 3), w1).addScaledVector(p2.fromArray(hi.nor, tri * 9 + 6), w2).normalize()
        const curv = w0 * hi.curv[tri * 3] + w1 * hi.curv[tri * 3 + 1] + w2 * hi.curv[tri * 3 + 2]
        all.set([...toTangent(hn, t, w, n), dist - th, hits[k * 8 + 2], ...toTangent(b.fromArray(hits, k * 8 + 4), t, w, n), curv, hits[k * 8 + 3], ...idColor(hi.id[tri])], at)
        hMin = Math.min(hMin, dist - th)
        hMax = Math.max(hMax, dist - th)
        kSum += Math.abs(curv)
        if (k % 4096 === 0) yield
      }
    }
    await drive(post(), step, 0.72)
    if (missed) log(`${missed} of ${count} texels found no high-poly surface within ±${dist.toPrecision(3)}: raise ray_distance`)

    // height and curvature to [0, 1]: height over its own range (reported), curvature at 4× its mean magnitude
    if (missed === count) throw new Error(`no texel found the high mesh within ±${dist.toPrecision(3)}: raise ray_distance, or check the _high and _low meshes overlap`)
    if (self) hMin = hMax = 0 // nothing to displace: flat height
    const kScale = 0.125 / Math.max(1e-12, kSum / (count - missed))
    for (let i = 0; i < res * res; i++) {
      if (!filled[i]) continue
      const h = all[i * C + 3]
      all[i * C + 3] = self || Number.isNaN(h) ? 0.5 : (h - hMin) / Math.max(1e-12, hMax - hMin)
      all[i * C + 8] = Math.min(1, Math.max(0, 0.5 + all[i * C + 8] * kScale))
    }
    // R5: every map gets the same edge padding
    await drive(dilate(all, filled, res, C, o.padding), step, 0.8)

    const height = plane(all, 3, 0)
    const ch = resample(height, res, o.cone_size)
    const { cone, ms: coneMs } = await coneMap(ch, o.cone_size, false, true, p => step(0.8 + p * 0.15))
    const png = async (at: number, c: number) => pngBytes(planes(res, res, ...Array.from({ length: c }, (_, i) => plane(all, at, i))))
    const files: Record<string, Uint8Array> = {}
    let at = 0
    for (const [name, c] of Object.entries(MAP)) { files[`meshmaps.${name}.png`] = await png(at, c); at += c }
    files['meshmaps.cone.png'] = await pngBytes(planes(o.cone_size, o.cone_size, ch, cone.map(Math.sqrt), ch))
    files['meshmaps.height.f32.bin'] = new Uint8Array(Float32Array.from(height, v => hMin + v * (hMax - hMin)).buffer)

    // the low mesh alone, with its maps on, MikkTSpace tangents and per-vertex curvature for silhouette POM (R3)
    for (const p of lo) {
      const nor = p.prim.getAttribute('NORMAL')!.getArray() as Float32Array
      p.prim.setAttribute('_CURVATURE', doc.createAccessor().setType('SCALAR').setArray(vertexCurvature(p.pos, nor, p.idx)).setBuffer(p.prim.getAttribute('POSITION')!.getBuffer()))
      const mat = p.prim.getMaterial() ?? doc.createMaterial('meshmaps')
      const tex = (name: string) => doc.createTexture(name).setMimeType('image/png').setImage(files[`meshmaps.${name}.png`])
      p.prim.setMaterial(mat.setNormalTexture(tex('normal')).setOcclusionTexture(tex('ao')))
    }
    for (const node of doc.getRoot().listNodes()) if (named(HIGH)(node)) node.dispose()
    await doc.transform(fn.prune())
    files['meshmaps.glb'] = await io.writeBinary(doc)
    await step(1)

    const data = {
      resolution: res, texels: count, missed, ray_distance: dist, occlusion_distance: occ, rays: o.rays, gpu_ms: +(ms + coneMs).toFixed(1),
      height_range: [hMin, hMax], curvature_scale: kScale, cone_size: o.cone_size,
      high_triangles: hi.id.length, low_triangles: low.id.length,
      layout: { normal: 'tangent space, +Y (OpenGL), MikkTSpace', height: 'R = (h − min) / (max − min), h along the low normal, + outside', ao: 'R', bent: 'tangent space like normal', curvature: '0.5 + k · curvature_scale, convex > 0.5', thickness: 'R = mean inside hit distance ÷ occlusion_distance', id: 'one colour per high part', cone: 'R height · G sqrt(relaxed cone ratio)' },
    }
    files['meshmaps.json'] = new TextEncoder().encode(JSON.stringify(data, null, 2))
    return { data, files }
  },
} satisfies WebModule

/** Box-filters an n×n plane down to m×m. */
function resample(src: Float32Array, n: number, m: number) {
  const out = new Float32Array(m * m)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out[Math.floor((y * m) / n) * m + Math.floor((x * m) / n)] += src[y * n + x]
  return out.map(v => (v * m * m) / (n * n))
}
