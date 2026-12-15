import type { Document } from '@gltf-transform/core'
import { buildBvh } from '../../../../src/utils/bvh'
import { loadGltf } from '../../../../src/utils/gltfIo'
import { dispatch, gpu, read, sliced, storage } from '../../../../src/utils/gpu'
import { planes, pngBytes } from '../../../../src/utils/pixels'
import { writePly } from '../../../../src/utils/ply'
import type { WebCtx, WebModule } from '../../../../src/utils/webModules'
import { dilate, rasterize } from '../lightbaker/raster'
import { type Encoding, evaluate, evaluator, fibonacci, type Lang, type Output } from './basis'
import { check, gather, texelItems, texelSource, vertexItems } from './scene'
import { REDUCE, VALUES } from './trace'

const TESTS = 64
const METRICS = ['axis6', 'sh1', 'sh2', 'axis6_vs_sh1', 'axis6_vs_sh2', 'sh1_vs_sh2'] as const
/** 15 f32 per element (vertex or texel): SH c0..c8, Axis 6 +x +y +z −x −y −z. */
export const STRIDE = 15
/** What the Screen draws while a bake runs and after it: `values` per vertex (part `counts`) or per texel (`res`²). */
export interface Live { output: Output, values: Float32Array, counts: number[], res: number, uv: string, rays: number, total: number }

/** Runs a generator, yielding a frame to the UI every ~6 ms. */
export async function drive<T>(g: Generator<unknown, T>, step: WebCtx['step'], p: number) {
  let t = performance.now()
  for (let r = g.next(); ; r = g.next()) {
    if (r.done) return r.value
    if (performance.now() - t > 6) { await step(p); t = performance.now() }
  }
}

// Live re-bakes on every option change: keep the parsed scene and its BVH while the input stays the same.
// shortcut: keyed by path, so a file edited on disk needs to be dropped again
let cache: { input: string, io: Awaited<ReturnType<typeof loadGltf>>['io'], doc: Document, scene: ReturnType<typeof gather>, bvh: { nodes: Float32Array, tris: Float32Array } } | undefined
async function prepare(input: string, step: WebCtx['step'], log: WebCtx['log']) {
  if (cache?.input === input) return cache
  const { io, doc, fn } = await loadGltf(input)
  let scene = gather(doc)
  if (scene.parts.some(p => !p.nor)) {
    await doc.transform(fn.normals({ overwrite: false }))
    scene = gather(doc)
    log('some meshes had no normals: generated smooth vertex normals')
  }
  if (!scene.parts.length) throw new Error('no triangle meshes in the scene')
  return cache = { input, io, doc, scene, bvh: await drive(buildBvh(scene.tris), step, 0.02) }
}

export default {
  info: {
    id: 'directional',
    editor: true,
    live: true,
    inputs: ['glb', 'gltf', 'ply'],
    outputs: ['glb', 'ply', 'png', 'bin', 'json', 'glsl', 'wgsl'],
    options: {
      properties: {
        output: { description: '`vertex`: values per vertex (GLB attributes + PLY). `texture`: values per texel of the UV layout (TEXCOORD_1, else TEXCOORD_0; must not overlap).', type: 'string', enum: ['vertex', 'texture'], default: 'vertex' },
        resolution: { description: 'Texture side in texels (texture output).', type: 'integer', minimum: 32, maximum: 2048, default: 256 },
        quantity: { description: '`visibility`: 1 where a ray escapes within the max distance, 0 where it hits. `thickness`: distance to the next surface from just inside, ÷ max distance (no surface within reach reads 0).', type: 'string', enum: ['visibility', 'thickness'], default: 'visibility' },
        space: { description: 'Frame the directions are stored in. `tangent` needs TANGENT on every mesh (MikkTSpace from your DCC) and follows skinning and normal maps; `object` is mesh-local.', type: 'string', enum: ['object', 'tangent'], default: 'object' },
        rays: { description: 'Rays per sample over the sphere (spherical Fibonacci). 1152 is the high preset. The view refines through 64 and 256 rays first.', type: 'integer', minimum: 128, maximum: 4096, default: 512 },
        cone: { description: 'Axis 6 cone half-angle, degrees: each of the 6 values is the mean inside this cone.', type: 'number', minimum: 20, maximum: 90, default: 45 },
        max_distance: { description: 'Ray length in scene units; 0 = the scene diagonal. Hits farther away count as open.', type: 'number', minimum: 0, default: 0 },
        distance_weighted: { description: 'Visibility becomes hit distance ÷ max distance instead of 0/1: near occluders darken more than far ones.', type: 'boolean', default: false },
        shader: { description: 'Language of the exported evaluator.', type: 'string', enum: ['glsl', 'wgsl'], default: 'glsl' },
      },
    },
  },

  async run({ input, options: o, step, log, preview }) {
    const { io, doc, scene: { parts, tris }, bvh } = await prepare(input, step, log)
    const output = o.output as Output
    const texture = output === 'texture'
    check(parts, o.space, texture)
    const res = o.resolution as number
    let hits: { index: Int32Array, items: Float32Array, tri: Int32Array, conflicts: number } | undefined
    let items: number[]
    if (texture) {
      const src = texelSource(parts)
      hits = await drive(rasterize(src.tris, src.normals, src.uv, res), step, 0.03)
      const overlap = hits.conflicts / Math.max(1, hits.tri.length)
      if (overlap > 0.01) throw new Error(`${parts[0].uvName} overlaps itself (${(overlap * 100).toFixed(1)}% of texels are shared), so texels would share values. Give the mesh a non-overlapping TEXCOORD_1, or use the per-vertex output.`)
      items = texelItems(parts, o.space, src, hits)
    }
    else {
      items = vertexItems(parts, o.space)
    }
    const elements = items.length / 20
    const counts = parts.map(p => p.pos.length / 3)
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    tris.forEach((x, i) => { lo[i % 3] = Math.min(lo[i % 3], x); hi[i % 3] = Math.max(hi[i % 3], x) })
    const diag = Math.hypot(...hi.map((h, k) => h - lo[k]))
    const maxd = o.max_distance > 0 ? o.max_distance : diag
    // oracle: a point far above the scene sees nothing, so every reading must be 1 (thickness: 0) in every direction
    items.push((lo[0] + hi[0]) / 2, hi[1] + 2 * maxd, (lo[2] + hi[2]) / 2, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0)
    const count = elements + 1
    log(`${elements.toLocaleString()} ${texture ? `texels (${res}²)` : 'vertices'}, ${(tris.length / 9).toLocaleString()} triangles, ${(count * (o.rays + TESTS)).toLocaleString()} ray queries`)

    // per element 15 values; textures scatter them into the image (dilated once, at the end)
    const pack = (out: Float32Array, final: boolean) => {
      const v = new Float32Array((texture ? res * res : elements) * STRIDE)
      const put = (dst: number, k: number) => v.set(out.subarray(k * 36, k * 36 + STRIDE), dst * STRIDE)
      if (!texture) for (let k = 0; k < elements; k++) put(k, k)
      else for (let i = 0; i < res * res; i++) if (hits!.index[i] >= 0) put(i, hits!.index[i])
      return final && texture ? drive(dilate(v, Uint8Array.from(hits!.index, i => +(i >= 0)), res, STRIDE), step, 0.97).then(() => v) : Promise.resolve(v)
    }
    const live = (values: Float32Array, rays: number): Live => ({ output, values, counts, res, uv: parts[0].uvName ?? '', rays, total: o.rays })

    const d = await gpu()
    const fixed = [storage(d, bvh.nodes), storage(d, bvh.tris), storage(d, new Float32Array(items))]
    const mode = o.quantity === 'thickness' ? 2 : o.distance_weighted ? 1 : 0
    const levels = [...[64, 256].filter(r => r < o.rays), o.rays as number]
    const work = levels.reduce((s, r) => s + r, 0)
    let done = 0
    let ms = 0
    let out = new Float32Array()
    try {
      for (const rays of levels) {
        const nd = rays + TESTS
        const dirs = new Float32Array(nd * 4)
        dirs.set(fibonacci(rays))
        dirs.set(fibonacci(TESTS, 1), rays * 4)
        const batch = Math.min(count, Math.floor(2 ** 24 / nd)) // values fit in 64 MiB and flat indices stay exact in the f32 uniform (≤ 2^24)
        const level = [storage(d, dirs), storage(d, batch * nd * 4), storage(d, count * 36 * 4)]
        const [dr, vals, res36] = level
        try {
          for (let i0 = 0; i0 < count; i0 += batch) {
            const b = Math.min(batch, count - i0)
            const p = (f: number) => step(0.05 + 0.9 * (done + rays * (i0 + f * b) / count) / work)
            ms += await sliced(b * nd, 2 ** 16, (s, n) => dispatch(d, VALUES, [s, n, nd, i0, diag * 2e-4, maxd, mode, 0], [...fixed, dr, vals], Math.min(n, 512), Math.ceil(n / 512)), p)
            ms += await sliced(b, 1024, (s, n) => dispatch(d, REDUCE, [s, n, rays, TESTS, i0, Math.cos(o.cone * Math.PI / 180), 0, 0], [dr, vals, res36], Math.min(n, 512), Math.ceil(n / 512)), async () => {})
          }
          out = new Float32Array(await read(d, res36))
        }
        finally {
          level.forEach(b => b.destroy())
        }
        done += rays
        if (rays < o.rays) preview(live(await pack(out, false), rays))
      }
    }
    finally {
      fixed.forEach(b => b.destroy())
    }

    const at = (k: number) => out.subarray(k * 36, k * 36 + 36)
    const open = at(elements)
    const test = fibonacci(TESTS, 1)
    const want = o.quantity === 'thickness' ? 0 : 1
    let oracle = 0
    for (let t = 0; t < TESTS; t++) {
      const dir = Array.from(test.subarray(t * 4, t * 4 + 3))
      for (const e of ['axis6', 'sh1', 'sh2'] as Encoding[]) oracle = Math.max(oracle, Math.abs(evaluate(e, Array.from(open.subarray(0, 9)), Array.from(open.subarray(9, 15)), dir) - want))
    }
    log(`oracle: an open point reads ${want} ± ${oracle.toExponential(1)} in every encoding`)
    const errors = Object.fromEntries(METRICS.map((name, m) => {
      let sa = 0
      let sq = 0
      let mx = 0
      for (let k = 0; k < elements; k++) {
        const e = at(k)
        sa += e[15 + m * 3]
        sq += e[16 + m * 3]
        mx = Math.max(mx, e[17 + m * 3])
      }
      const n = elements * TESTS
      return [name, { mean: +(sa / n).toFixed(4), rmse: +Math.sqrt(sq / n).toFixed(4), max: +mx.toFixed(4) }]
    }))

    const values = await pack(out, true)
    preview(live(values, o.rays))
    const lang = o.shader as Lang
    const files: Record<string, Uint8Array> = {
      'directional.values.f32.bin': new Uint8Array(values.buffer),
      [`directional.${lang}`]: new TextEncoder().encode(evaluator(lang, output)),
    }
    if (texture) {
      // runtime layout: 4 RGBA f32 planes t0..t3 back to back (see the evaluator header)
      const tex = new Float32Array(res * res * 16)
      for (let t = 0; t < 4; t++) for (let i = 0; i < res * res; i++) for (let c = 0; c < 4; c++) tex[(t * res * res + i) * 4 + c] = t * 4 + c < STRIDE ? values[i * STRIDE + t * 4 + c] : 1
      files['directional.tex.f32.bin'] = new Uint8Array(tex.buffer)
      const plane = (c: number) => Float32Array.from({ length: res * res }, (_, i) => Math.min(1, Math.max(0, values[i * STRIDE + c])))
      files['directional.axis_pos.png'] = await pngBytes(planes(res, res, plane(9), plane(10), plane(11)))
      files['directional.axis_neg.png'] = await pngBytes(planes(res, res, plane(12), plane(13), plane(14)))
    }
    else {
      // per-vertex attributes on the owning primitive; `_` prefix = application-specific in glTF
      const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer()
      const ply = { positions: [] as number[], normals: [] as number[], indices: [] as number[] }
      let start = 0
      for (const part of parts) {
        const n = part.pos.length / 3
        const pick = (from: number, len: number) => Float32Array.from({ length: n * len }, (_, i) => values[(start + Math.floor(i / len)) * STRIDE + from + (i % len)])
        for (const [name, type, from, len] of [['_VIS_SH0', 'VEC4', 0, 4], ['_VIS_SH1', 'VEC4', 4, 4], ['_VIS_SH2', 'SCALAR', 8, 1], ['_VIS_AXP', 'VEC3', 9, 3], ['_VIS_AXN', 'VEC3', 12, 3]] as const) {
          part.prim.getAttribute(name)?.dispose() // the cached document keeps the previous bake's accessors otherwise
          part.prim.setAttribute(name, doc.createAccessor().setType(type).setArray(pick(from, len)).setBuffer(buffer))
        }
        // PLY: every part merged in world space
        const w = items.slice(start * 20, (start + n) * 20)
        for (let i = 0; i < n; i++) { ply.positions.push(...w.slice(i * 20, i * 20 + 3)); ply.normals.push(...w.slice(i * 20 + 4, i * 20 + 7)) }
        ply.indices.push(...Array.from(part.idx, i => i + start))
        start += n
      }
      files['directional.glb'] = await io.writeBinary(doc)
      files['directional.ply'] = writePly({ positions: new Float32Array(ply.positions), normals: new Float32Array(ply.normals), indices: new Uint32Array(ply.indices) }, {
        names: ['vis_sh0', 'vis_sh1', 'vis_sh2', 'vis_sh3', 'vis_sh4', 'vis_sh5', 'vis_sh6', 'vis_sh7', 'vis_sh8', 'vis_axis_px', 'vis_axis_py', 'vis_axis_pz', 'vis_axis_nx', 'vis_axis_ny', 'vis_axis_nz'],
        values: values.subarray(0, elements * STRIDE),
      })
    }
    files['directional.json'] = new TextEncoder().encode(JSON.stringify({
      output, quantity: o.quantity, distance_weighted: o.quantity === 'visibility' && o.distance_weighted, space: o.space, rays: o.rays, cone_deg: o.cone, max_distance: maxd,
      frame: o.space === 'tangent' ? 'd = (dot(L, T), dot(L, B), dot(L, N)) with B = cross(N, T.xyz) · T.w, all mesh-local' : 'mesh-local (object) space',
      storage: texture
        ? { texture: 'directional.tex.f32.bin: 4 RGBA f32 planes of res² (t0 = c0..c3, t1 = c4..c7, t2 = c8 +x +y +z, t3 = −x −y −z 1), row 0 = v 0', resolution: res, uv: parts[0].uvName, previews: 'directional.axis_pos.png, directional.axis_neg.png (Axis 6, 8-bit)' }
        : { glb: 'directional.glb: _VIS_SH0 c0..c3, _VIS_SH1 c4..c7, _VIS_SH2 c8, _VIS_AXP +x +y +z, _VIS_AXN −x −y −z', ply: 'directional.ply: world space, vis_* properties' },
      convention: 'SH of f itself (three.js SphericalHarmonics3 order and basis), f(d) = Σ c_i Y_i(d); Axis 6 read as an ambient cube, f(d) = Σ d_a² · axis[sign(d_a)]',
      errors_vs_rays: errors,
      evaluator: `directional.${lang}`,
    }, null, 2))
    await step(1)
    return {
      data: {
        output, values: 'directional.values.f32.bin', counts, res, uv: parts[0].uvName ?? '', quantity: o.quantity, space: o.space, elements, triangles: tris.length / 9, rays: o.rays, tests: TESTS,
        ray_queries: count * (o.rays + TESTS), max_distance: +maxd.toFixed(4), gpu_ms: +ms.toFixed(1), bvh_nodes: bvh.nodes.length / 8,
        oracle_open_error: +oracle.toExponential(2), errors,
      },
      files,
    }
  },
} satisfies WebModule
