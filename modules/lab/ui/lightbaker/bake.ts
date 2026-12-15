import type { Document, Primitive } from '@gltf-transform/core'
import { convertFileSrc } from '@tauri-apps/api/core'
import { Matrix3, Matrix4, Vector3 } from 'three'
import { buildBvh, bvhHit } from '../../../../src/utils/bvh'
import { dispatch, gpu, read, storage } from '../../../../src/utils/gpu'
import { pngBytes } from '../../../../src/utils/pixels'
import { shIrradiance, type Sky, skySh } from '../../../../src/utils/sh'
import type { WebCtx, WebModule } from '../../../../src/utils/webModules'
import { rng } from '../bluenoise/vnc'
import { dilate, packTriangles, rasterize } from './raster'
import { bakeLit } from './lit'
import { LIGHT, PREVIEW, RAYS } from './trace'

const deg = Math.PI / 180
export const sunDir = (az: number, el: number) => [Math.cos(el * deg) * Math.cos(az * deg), Math.sin(el * deg), Math.cos(el * deg) * Math.sin(az * deg)]
export function skyOf(o: Record<string, any>): Sky {
  const k = o.sky_intensity
  return { zenith: [0.35 * k, 0.55 * k, 1 * k], horizon: [0.9 * k, 0.85 * k, 0.8 * k], ground: [o.ground * k * 0.5, o.ground * k * 0.45, o.ground * k * 0.4], sunDir: sunDir(o.sun_azimuth, o.sun_elevation), sun: [o.sun_intensity, o.sun_intensity, o.sun_intensity] } // white: the tracer takes one sun value
}

/** Runs a generator, yielding a frame to the UI every ~6 ms. */
export async function drive<T>(g: Generator<unknown, T>, step: WebCtx['step'], p: number) {
  let t = performance.now()
  for (let r = g.next(); ; r = g.next()) {
    if (r.done) return r.value
    if (performance.now() - t > 6) { await step(p); t = performance.now() }
  }
}

async function load(input: string) {
  const [core, ext, fn, meshopt] = await Promise.all([import('@gltf-transform/core'), import('@gltf-transform/extensions'), import('@gltf-transform/functions'), import('meshoptimizer')])
  await Promise.all([meshopt.MeshoptDecoder.ready, meshopt.MeshoptEncoder.ready])
  // shortcut: duplicates useScript's IO setup (no Draco either); share one loader when a third caller appears
  const io = new core.WebIO().registerExtensions(ext.ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': meshopt.MeshoptDecoder, 'meshopt.encoder': meshopt.MeshoptEncoder })
  const bytes = new Uint8Array(await (await fetch(convertFileSrc(input))).arrayBuffer())
  const doc = new TextDecoder().decode(bytes.subarray(0, 4)) === 'glTF'
    ? await io.readBinary(bytes)
    : await io.readJSON({ json: JSON.parse(new TextDecoder().decode(bytes)), resources: {} }) // shortcut: .gltf with external buffers fails; bake the .glb
  return { io, doc, fn, core }
}

/** World-space triangles of every mesh instance; the first instance of each primitive owns its lightmap texels. */
function gather(doc: Document) {
  const all: number[] = []
  const owned: { prim: Primitive, start: number, tris: number }[] = []
  const nrm: number[] = []
  const seen = new Set<Primitive>()
  const v = new Vector3()
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0] // `scene` is optional in glTF
  for (const node of scene?.listChildren().flatMap(n => [n, ...descend(n)]) ?? []) {
    const mesh = node.getMesh()
    if (!mesh) continue
    const m = new Matrix4().fromArray(node.getWorldMatrix())
    const nm = new Matrix3().getNormalMatrix(m)
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== 4) continue // triangles only
      const pos = prim.getAttribute('POSITION')!
      const nor = prim.getAttribute('NORMAL')
      const idx = prim.getIndices()
      const count = idx ? idx.getCount() : pos.getCount()
      const first = !seen.has(prim)
      seen.add(prim)
      if (first) owned.push({ prim, start: all.length / 9, tris: count / 3 })
      for (let i = 0; i < count; i++) {
        const k = idx ? idx.getScalar(i) : i
        all.push(...v.fromArray(pos.getElement(k, [0, 0, 0])).applyMatrix4(m).toArray())
        if (first) nrm.push(...(nor ? v.fromArray(nor.getElement(k, [0, 0, 0])).applyMatrix3(nm).normalize().toArray() : [0, 0, 0]))
      }
    }
  }
  return { all: new Float32Array(all), owned, nrm: new Float32Array(nrm) }
}
const descend = (n: import('@gltf-transform/core').Node): import('@gltf-transform/core').Node[] => n.listChildren().flatMap(c => [c, ...descend(c)])

export default {
  info: {
    id: 'lightbaker',
    editor: true,
    inputs: ['glb', 'gltf'],
    outputs: ['glb', 'png', 'bin', 'json'],
    options: {
      properties: {
        lightmap: { description: 'Bake an SH L1 lightmap (needs or generates TEXCOORD_1).', type: 'boolean', default: true },
        resolution: { description: 'Lightmap side in texels.', type: 'integer', minimum: 64, maximum: 2048, default: 512 },
        uv: { description: '`auto` uses TEXCOORD_1, else TEXCOORD_0 if it is a non-overlapping atlas, else one chart per triangle. `generate` always repacks per triangle (unwelds; small meshes only).', type: 'string', enum: ['auto', 'generate'], default: 'auto' },
        probes: { description: 'Bake an SH L2 irradiance probe grid over the scene bounds.', type: 'boolean', default: true },
        probes_x: { description: 'Probes along X.', type: 'integer', minimum: 1, maximum: 16, default: 4 },
        probes_y: { description: 'Probes along Y.', type: 'integer', minimum: 1, maximum: 16, default: 3 },
        probes_z: { description: 'Probes along Z.', type: 'integer', minimum: 1, maximum: 16, default: 4 },
        samples: { description: 'Rays per texel and per probe (R2-stratified).', type: 'integer', minimum: 16, maximum: 4096, default: 256 },
        sun_azimuth: { description: 'Sun direction around Y, degrees (drag the sun in the editor).', type: 'number', minimum: 0, maximum: 360, default: 40 },
        sun_elevation: { description: 'Sun height above the horizon, degrees.', type: 'number', minimum: -10, maximum: 90, default: 45 },
        sun_intensity: { description: 'Sun irradiance on a surface facing it; daylight is roughly 5–10× the sky term.', type: 'number', minimum: 0, maximum: 20, default: 8 },
        sun_angle: { description: 'Sun cone half-angle in degrees: the penumbra width.', type: 'number', minimum: 0, maximum: 10, default: 1.5 },
        sky_intensity: { description: 'Sky radiance scale (blue zenith to warm horizon).', type: 'number', minimum: 0, maximum: 4, default: 1 },
        ground: { description: 'Radiance below the horizon, as a ground albedo.', type: 'number', minimum: 0, maximum: 1, default: 0.3 },
        albedo: { description: 'Albedo of every surface for the bounce.', type: 'number', minimum: 0, maximum: 1, default: 0.6 },
        bounce: { description: 'One diffuse bounce (else sky and sun only, like baked AO).', type: 'boolean', default: true },
        lit_exposure: { description: 'Exposure of `lightbaker.lit.glb`, the copy with lighting baked into its base colour (unlit, any viewer).', type: 'number', minimum: 0.1, maximum: 4, default: 1 },
      },
    },
  },

  async run({ input, options: o, step, log, preview: emit }) {
    const { io, doc, fn } = await load(input)
    let g = gather(doc)
    // auto: TEXCOORD_1, else TEXCOORD_0 when it is a non-overlapping atlas (scans and baked assets usually are), else generated charts
    const has = (name: string) => g.owned.every(x => x.prim.getAttribute(name))
    let uvSource = o.uv === 'generate' ? 'generated' : has('TEXCOORD_1') ? 'TEXCOORD_1' : has('TEXCOORD_0') ? 'TEXCOORD_0' : 'generated'
    if (o.lightmap && uvSource === 'generated') {
      await doc.transform(fn.unweld()) // per-triangle charts need their own vertices
      g = gather(doc)
      uvSource = 'generated'
    }
    const { all, owned, nrm } = g
    if (!all.length) throw new Error('no triangles in the scene')
    log(`${all.length / 9} triangles, ${owned.length} primitives, UV2 ${uvSource}`)

    // lightmap texels
    const res = o.resolution as number
    let raster: { index: Int32Array, items: Float32Array, tri: Int32Array, attr: Float32Array, missed: number, conflicts: number } | undefined
    if (o.lightmap) {
      const ownedTris = new Float32Array(owned.reduce((n, x) => n + x.tris, 0) * 9)
      const ownedNrm = new Float32Array(ownedTris.length)
      let at = 0
      for (const x of owned) {
        ownedTris.set(all.subarray(x.start * 9, (x.start + x.tris) * 9), at * 9)
        at += x.tris
      }
      ownedNrm.set(nrm.subarray(0, ownedNrm.length))
      // missing normals: face normals
      for (let t = 0; t < ownedTris.length / 9; t++) {
        if (ownedNrm[t * 9] || ownedNrm[t * 9 + 1] || ownedNrm[t * 9 + 2]) continue
        const a = new Vector3().fromArray(ownedTris, t * 9)
        const n = new Vector3().fromArray(ownedTris, t * 9 + 3).sub(a).cross(new Vector3().fromArray(ownedTris, t * 9 + 6).sub(a)).normalize().toArray()
        ownedNrm.set([...n, ...n, ...n], t * 9)
      }
      // per-triangle UVs of one attribute, in owned-triangle order (6 floats per triangle)
      const readUv = (name: string) => {
        const out = new Float32Array(ownedTris.length / 9 * 6)
        let t = 0
        for (const x of owned) {
          const a = x.prim.getAttribute(name)!
          const idx = x.prim.getIndices()
          for (let i = 0; i < x.tris * 3; i++) out.set(a.getElement(idx ? idx.getScalar(i) : i, [0, 0]), t * 6 + i * 2)
          t += x.tris
        }
        return out
      }
      let uv: Float32Array
      if (uvSource === 'generated') {
        uv = packTriangles(ownedTris, res).uv
        let t = 0
        for (const x of owned) {
          const a = doc.createAccessor().setType('VEC2').setArray(uv.slice(t * 6, (t + x.tris) * 6)).setBuffer(doc.getRoot().listBuffers()[0])
          x.prim.setAttribute('TEXCOORD_1', a)
          t += x.tris
        }
      }
      else {
        uv = readUv(uvSource)
        if (uv.some(v => v < 0 || v > 1)) throw new Error(`${uvSource} leaves the 0–1 square (tiling UVs), so it cannot hold a lightmap. Add TEXCOORD_1, or set uv to generate (small meshes only).`)
      }
      // each texel's texture UV, for baking lighting into the albedo (lit GLB)
      const uv0 = owned.every(x => x.prim.getAttribute('TEXCOORD_0')) ? readUv('TEXCOORD_0') : undefined
      raster = await drive(rasterize(ownedTris, ownedNrm, uv, res, uv0), step, 0.02)
      const overlap = raster.conflicts / Math.max(1, raster.items.length / 8)
      // a few shared texels are edge rounding; more means mirrored or stacked UV islands that would share lighting
      if (uvSource === 'TEXCOORD_0' && overlap > 0.01) throw new Error(`TEXCOORD_0 overlaps itself (${(overlap * 100).toFixed(1)}% of texels are shared), so it cannot hold a lightmap. Add TEXCOORD_1, or set uv to generate (small meshes only).`)
      // the runtime and the editor read the lightmap through TEXCOORD_1
      if (uvSource === 'TEXCOORD_0') for (const x of owned) x.prim.setAttribute('TEXCOORD_1', x.prim.getAttribute('TEXCOORD_0'))
      log(`${raster.items.length / 8} lightmap texels covered of ${res * res}, ${raster.missed} triangles own no texel`)
    }

    // scene bounds, probes and the sky oracle point
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < all.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], all[i])
      hi[i % 3] = Math.max(hi[i % 3], all[i])
    }
    const diag = Math.hypot(...hi.map((h, k) => h - lo[k]))
    const dims = [o.probes_x, o.probes_y, o.probes_z] as number[]
    const probes: number[] = []
    if (o.probes) {
      for (let z = 0; z < dims[2]; z++) for (let y = 0; y < dims[1]; y++) for (let x = 0; x < dims[0]; x++) {
        const t = [x, y, z].map((v, k) => (v + 0.5) / dims[k]) // cell centres: never on the bounds, where floors and walls are
        probes.push(...t.map((f, k) => lo[k] + (hi[k] - lo[k]) * f), 0, 0, 1, 0, 0)
      }
    }
    const oracle = [(lo[0] + hi[0]) / 2, hi[1] + diag, (lo[2] + hi[2]) / 2, 0, 0, 1, 0, 1]
    const texels = raster?.items ?? new Float32Array()
    const items = new Float32Array(texels.length + probes.length + oracle.length)
    items.set(texels)
    items.set(probes, texels.length)
    items.set(oracle, texels.length + probes.length)
    const count = items.length / 8

    const bvh = await drive(buildBvh(all), step, 0.04)
    log(`BVH: ${bvh.nodes.length / 8} nodes`)
    const d = await gpu()
    const sky = skyOf(o)
    const bufs = { nd: storage(d, bvh.nodes), tr: storage(d, bvh.tris), it: storage(d, items), acc: storage(d, count * 9 * 16) }
    const total = o.samples as number
    const eps = diag * 1e-4
    let ms = 0
    let sh: Float32Array
    let mismatches = 0
    try {
      // oracle 1: GPU traversal against the CPU one (itself tested against brute force)
      const r = rng(9)
      const rays = new Float32Array(256 * 8)
      for (let i = 0; i < 256; i++) {
        const dir = [r() - 0.5, r() - 0.5, r() - 0.5]
        rays.set([...lo.map((l, k) => l + (hi[k] - l) * r()), 0, ...dir, 0], i * 8)
      }
      const rb = storage(d, rays)
      const hb = storage(d, 256 * 4)
      await dispatch(d, RAYS, [0, 256, 0, 0, ...Array(20).fill(0)], [bufs.nd, bufs.tr, rb, hb], 512, 1)
      const gpuHits = new Float32Array(await read(d, hb))
      rb.destroy()
      hb.destroy()
      for (let i = 0; i < 256; i++) {
        const cpu = bvhHit(bvh.nodes, bvh.tris, Array.from(rays.subarray(i * 8, i * 8 + 3)), Array.from(rays.subarray(i * 8 + 4, i * 8 + 7)))
        const gpuT = gpuHits[i] >= 1e30 ? Infinity : gpuHits[i]
        if (!(gpuT === cpu || Math.abs(gpuT - cpu) <= diag * 1e-4)) mismatches++
      }
      log(`oracle: ${mismatches}/256 GPU rays disagree with the CPU BVH`)

      const params = (first: number, n: number, s0: number, spp: number) => [first, n, s0, spp, ...sky.sunDir, sky.sun[0], ...sky.zenith, o.sun_angle * deg, ...sky.horizon, o.albedo, ...sky.ground, o.bounce ? 1 : 0, eps, total, 17, 0]
      // sample passes of up to 8 rays; within a pass, item ranges sized to ~4 ms
      let span = Math.max(64, Math.floor(2 ** 16 / 8))
      // progressive preview: irradiance so far, packed on the GPU, scattered into the lightmap, handed to the editor
      const texelCount = texels.length / 8
      let shown = 0
      const live = async (samples: number) => {
        const pb = storage(d, texelCount * 4)
        let packed: Uint32Array
        try {
          await dispatch(d, PREVIEW, [texelCount, 1 / samples, 0, 0], [bufs.acc, pb], 512, Math.ceil(texelCount / 512))
          packed = new Uint32Array(await read(d, pb))
        }
        finally {
          pb.destroy()
        }
        const img = new Uint32Array(res * res)
        for (let i = 0; i < res * res; i++) if (raster!.index[i] >= 0) img[i] = packed[raster!.index[i]]
        emit({ res, pixels: new Uint8Array(img.buffer), uv: uvSource === 'TEXCOORD_0' ? 0 : uvSource === 'TEXCOORD_1' ? 1 : -1, samples, total })
      }
      for (let s0 = 0; s0 < total; s0 += 8) {
        const spp = Math.min(8, total - s0)
        for (let first = 0; first < count;) {
          const n = Math.min(span, count - first)
          const t = await dispatch(d, LIGHT, params(first, n, s0, spp), [bufs.nd, bufs.tr, bufs.it, bufs.acc], 512, Math.ceil(n / 512))
          ms += t
          first += n
          span = Math.max(64, Math.round(n * Math.min(2, 4 / Math.max(t, 0.25))))
          await step(0.05 + 0.9 * ((s0 + spp * first / count) / total))
        }
        if (raster && performance.now() - shown > 1500) {
          await live(s0 + spp)
          shown = performance.now()
        }
      }
      sh = new Float32Array(await read(d, bufs.acc)).map(v => v / total)
    }
    finally {
      Object.values(bufs).forEach(b => b.destroy())
    }
    const coeffs = (item: number, n: number) => Array.from({ length: n }, (_, i) => [0, 1, 2].map(c => sh[(item * 9 + i) * 4 + c]))

    // oracle 2: the point above the scene sees only sky and sun, compare with quadrature
    const got = shIrradiance(coeffs(count - 1, 9), [0, 1, 0])
    const want = shIrradiance(skySh(sky, true), [0, 1, 0])
    const skyErr = Math.abs(got[1] - want[1]) / Math.max(want[1], 1e-6)
    log(`oracle: sky irradiance ${got[1].toFixed(3)} vs ${want[1].toFixed(3)} analytic (${(skyErr * 100).toFixed(2)}%)`)

    const files: Record<string, Uint8Array> = {}
    let covered = 0
    let ringing = 0
    let rung = 0
    if (raster) {
      const lm = new Float32Array(res * res * 12)
      const preview = new Float32Array(res * res * 3)
      const filled = new Uint8Array(res * res)
      for (let i = 0; i < res * res; i++) {
        const it = raster.index[i]
        if (it < 0) continue
        const c = coeffs(it, 4)
        const n = Array.from(texels.subarray(it * 8 + 4, it * 8 + 7))
        // L1 of a delta sun rings (0.75·E facing it, a step at the terminator): rescale each channel so the SH
        // evaluated at the texel normal equals the exact irradiance traced alongside
        const exact = [0, 1, 2].map(ch => sh[(it * 9 + ch) * 4 + 3])
        const approx = shIrradiance(c, n)
        for (let ch = 0; ch < 3; ch++) {
          if (exact[ch] > 1e-4) { ringing += Math.abs(approx[ch] - exact[ch]) / exact[ch]; rung++ }
          const s = approx[ch] > 1e-6 ? Math.min(4, Math.max(0, exact[ch] / approx[ch])) : 1
          for (const ci of c) ci[ch] *= s
        }
        lm.set(c.flat(), i * 12)
        preview.set(exact.map(v => Math.max(0, v) / Math.PI), i * 3)
        filled[i] = 1
        covered++
        if (i % 65536 === 0) await step(0.96)
      }
      await drive(dilate(lm, filled.slice(), res, 12), step, 0.97)
      await drive(dilate(preview, filled, res, 3), step, 0.98)
      const px = new Uint8ClampedArray(res * res * 4)
      for (let i = 0; i < res * res; i++) {
        for (let c = 0; c < 3; c++) px[i * 4 + c] = 255 * (preview[i * 3 + c] / (1 + preview[i * 3 + c])) ** (1 / 2.2) // Reinhard + gamma, preview only
        px[i * 4 + 3] = 255
      }
      files['lightmap.sh.f32.bin'] = new Uint8Array(lm.buffer)
      files['lightmap.png'] = await pngBytes({ data: px, width: res, height: res })
      files['lightbaker.glb'] = await io.writeBinary(doc)
      await bakeLit(doc, owned.map(x => x.prim), preview, res, uvSource === 'TEXCOORD_0', raster, o.lit_exposure, step)
      await doc.transform(fn.prune())
      files['lightbaker.lit.glb'] = await io.writeBinary(doc)
    }
    if (o.probes) {
      const n = probes.length / 8
      const first = texels.length / 8
      files['probes.sh.f32.bin'] = new Uint8Array(Float32Array.from({ length: n * 27 }, (_, i) => sh[((first + Math.floor(i / 27)) * 9 + Math.floor((i % 27) / 3)) * 4 + (i % 3)]).buffer)
      files['probes.json'] = new TextEncoder().encode(JSON.stringify({ dims, min: lo, max: hi, order: 'x fastest, then y, then z', positions: 'cell centres: min + (i + 0.5) / dims · (max − min)', layout: '9 coefficients × rgb f32 per probe', convention: 'three.js SphericalHarmonics3 (radiance); LightProbe.sh.fromArray(probe)' }, null, 2))
    }
    await step(1)
    return {
      data: {
        glb: raster ? 'lightbaker.glb' : undefined, lit: raster ? 'lightbaker.lit.glb' : undefined, lightmap: raster ? 'lightmap.sh.f32.bin' : undefined, png: raster ? 'lightmap.png' : undefined, probes: o.probes ? 'probes.sh.f32.bin' : undefined,
        resolution: res, covered, uv_overlap: raster ? +(raster.conflicts / Math.max(1, raster.items.length / 8)).toFixed(4) : 0, triangles: all.length / 9, bvh_nodes: bvh.nodes.length / 8, uv: uvSource, probe_dims: dims, bounds: [lo, hi],
        gpu_ms: +ms.toFixed(1), oracle_ray_mismatches: mismatches, oracle_sky_error: +skyErr.toFixed(4), l1_ringing_corrected: rung ? +(ringing / rung).toFixed(4) : 0, triangles_without_texel: raster?.missed ?? 0,
        lightmap_layout: 'per texel 12 f32: SH L0, L1 (y, z, x) × rgb, three.js convention; irradiance = getIrradianceAt(normal)',
      },
      files,
    }
  },
} satisfies WebModule
