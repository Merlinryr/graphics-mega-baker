import { buildBvh } from '../../../../src/utils/bvh'
import { loadGltf } from '../../../../src/utils/gltfIo'
import { dispatch, gpu, read, sliced, storage } from '../../../../src/utils/gpu'
import type { WebCtx, WebModule } from '../../../../src/utils/webModules'
import { rng } from '../bluenoise/vnc'
import { drive, skyOf } from '../lightbaker/bake'
import { atlasSize, blend, classify, DEP, emptyVolume, grid, IRR, probeCount, rayDirs, relocate, sampleVolume, skyReference, type Volume, weights } from './ddgi'
import { gather } from './scene'
import { CHECK, RAYS, SAMPLE } from './trace'
import tsl from './tsl.ts?raw'

export type Scene = ReturnType<typeof gather>

/**
 * The DDGI bake: probes over the scene bounds, 3 relocation passes, one classification pass, then one pass per bounce, each
 * shading hits with the volume of the previous one. Rays are traced on the GPU (the light baker's BVH), blended on the CPU (ddgi.ts).
 */
export async function bakeVolume({ tris, albedo }: Scene, o: Record<string, any>, step: WebCtx['step'], log: WebCtx['log']) {
  if (!tris.length) throw new Error('no triangles in the scene')
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < tris.length; i++) { lo[i % 3] = Math.min(lo[i % 3], tris[i]); hi[i % 3] = Math.max(hi[i % 3], tris[i]) }
  const layout = grid(lo, hi, o.density)
  const P = probeCount(layout)
  const R = o.rays as number
  const [dw, dh] = atlasSize(layout, DEP)
  if (dw > 8192 || dh > 8192) throw new Error(`the depth atlas would be ${dw}×${dh}, past what WebGPU loads (8192): lower density`)
  if ((P + 1) * R > 2 ** 22) throw new Error(`${P} probes × ${R} rays is past 4M rays per pass: lower density or rays`)
  log(`${tris.length / 9} triangles, ${layout.counts.join('×')} = ${P} probes, spacing ${layout.spacing.map(s => s.toFixed(3)).join(' × ')}; bounds = scene AABB (editing bounds in the M25 editor is out of scope)`)

  const bvh = await drive(buildBvh(tris), step, 0.02)
  const sorted = new Float32Array(albedo.length)
  for (let i = 0; i < sorted.length; i++) sorted[i] = albedo[bvh.order[i >> 2] * 4 + (i & 3)]
  const d = await gpu()
  const vol = emptyVolume(layout)
  const sky = skyOf(o)
  const diag = Math.hypot(...hi.map((h, k) => h - lo[k]))
  const oracle = [(lo[0] + hi[0]) / 2, hi[1] + diag, (lo[2] + hi[2]) / 2] // sees only sky in its upper hemisphere
  const l = layout
  const volParams = [...l.origin, l.maxDistance, ...l.spacing, l.normalBias, ...l.counts, l.viewBias]
  const b = {
    nd: storage(d, bvh.nodes), tr: storage(d, bvh.tris), alb: storage(d, sorted), dirs: storage(d, R * 16),
    probes: storage(d, vol.probes), irr: storage(d, vol.irradiance), dep: storage(d, vol.depth), out: storage(d, (P + 1) * R * 16),
  }
  const passes = 4 + o.bounces
  let done = 0
  let ms = 0
  const pass = async (dirs: Float32Array, bounce: boolean) => {
    for (const [buf, data] of [[b.dirs, dirs], [b.probes, vol.probes], [b.irr, vol.irradiance], [b.dep, vol.depth]] as const) d.queue.writeBuffer(buf, 0, data)
    const params = (first: number, count: number) => [first, count, R, P, ...sky.sunDir, sky.sun[0], ...sky.zenith, diag * 1e-4, ...sky.horizon, bounce ? 1 : 0, ...sky.ground, 0, ...oracle, 0, ...volParams]
    ms += await sliced((P + 1) * R, 4096, (first, count) => dispatch(d, RAYS, params(first, count), [b.nd, b.tr, b.alb, b.dirs, b.probes, b.irr, b.dep, b.out], 512, Math.ceil(count / 512)), f => step(0.05 + 0.85 * (done + f) / passes))
    done++
    return new Float32Array(await read(d, b.out))
  }

  let skyError = 0
  let mismatches = 0
  let active = 0
  try {
    const fixed = rayDirs(R) // RTXGI relocates and classifies with fixed (unrotated) rays
    for (let i = 0; i < 3; i++) relocate(vol, await pass(fixed, false), fixed)
    active = classify(vol, await pass(fixed, false), fixed)
    const acc = new Float32Array(P * DEP * DEP * 3)
    const r = rng(17)
    let rays = new Float32Array()
    let dirs = fixed
    for (let k = 0; k < o.bounces; k++) {
      dirs = rayDirs(R, r)
      rays = await pass(dirs, k > 0)
      await drive(blend(vol, rays, weights(dirs), acc), step, 0.05 + 0.85 * done / passes)
    }
    // oracle 1: the probe above the scene, facing up, against sky quadrature (V1)
    let [num, den] = [[0, 0, 0], 0]
    for (let k = 0; k < R; k++) {
      const c = Math.max(0, dirs[k * 4 + 1])
      for (let ch = 0; ch < 3; ch++) num[ch] += c * rays[(P * R + k) * 4 + ch]
      den += c
    }
    num = num.map(x => x / den)
    const want = skyReference(sky, [0, 1, 0])
    skyError = Math.max(...want.map((w, ch) => Math.abs(num[ch] - w) / w))
    log(`oracle: sky E/π facing up ${num[1].toFixed(3)} vs ${want[1].toFixed(3)} by quadrature (${(skyError * 100).toFixed(2)}%)`)
    // oracle 2: the WGSL sampling (probes.wgsl) against the CPU reference at random points
    const g = rng(5)
    const pts = new Float32Array(256 * 12)
    const unit = () => { const v = [g() - 0.5, g() - 0.5, g() - 0.5]; const n = Math.hypot(...v); return v.map(x => x / n) }
    for (let i = 0; i < 256; i++) pts.set([...lo.map((x, k) => x + (hi[k] - x) * g()), 0, ...unit(), 0, ...unit(), 0], i * 12)
    const [pb, res] = [storage(d, pts), storage(d, 256 * 16)]
    d.queue.writeBuffer(b.probes, 0, vol.probes)
    d.queue.writeBuffer(b.irr, 0, vol.irradiance)
    d.queue.writeBuffer(b.dep, 0, vol.depth)
    await dispatch(d, CHECK, [256, 0, 0, 0, ...volParams], [b.probes, b.irr, b.dep, pb, res], 512, 1)
    const gpuE = new Float32Array(await read(d, res))
    pb.destroy()
    res.destroy()
    const v3 = (i: number, k: number) => Array.from(pts.subarray(i * 12 + k * 4, i * 12 + k * 4 + 3))
    for (let i = 0; i < 256; i++) {
      const cpu = sampleVolume(vol, v3(i, 0), v3(i, 1), v3(i, 2))
      if (cpu.some((c, ch) => Math.abs(gpuE[i * 4 + ch] - c) > 1e-3 + 1e-2 * Math.abs(c))) mismatches++
    }
    log(`oracle: ${mismatches}/256 GPU volume samples disagree with the CPU reference`)
  }
  finally {
    Object.values(b).forEach(x => x.destroy())
  }
  let relocated = 0
  for (let p = 0; p < P; p++) if (vol.probes[p * 4] || vol.probes[p * 4 + 1] || vol.probes[p * 4 + 2]) relocated++
  let energy = 0
  for (let i = 0; i < vol.irradiance.length; i += 4) energy += vol.irradiance[i] + vol.irradiance[i + 1] + vol.irradiance[i + 2]
  if (!(energy > 0)) throw new Error('the probe volume came out black: nothing lit reaches the probes')
  log(`${active}/${P} probes active, ${relocated} relocated, ${o.bounces} bounce(s) × ${R} rays, ${(ms / 1000).toFixed(2)} s GPU`)
  return { vol, stats: { probes: P, active, relocated, gpu_ms: +ms.toFixed(1), oracle_sky_error: +skyError.toFixed(4), oracle_gpu_mismatches: mismatches, bounds: [lo, hi], sky } }
}

export default {
  info: {
    id: 'probes',
    inputs: ['glb', 'gltf'],
    outputs: ['bin', 'json', 'wgsl', 'ts'],
    options: {
      properties: {
        density: { description: 'Probes along the longest axis of the scene bounds; the other axes follow at the same spacing.', type: 'integer', minimum: 2, maximum: 32, default: 8 },
        rays: { description: 'Rays per probe and pass (spherical Fibonacci, randomly rotated each bounce).', type: 'integer', enum: [64, 128, 256, 512, 1024], default: 256 },
        bounces: { description: 'Light bounces: each pass shades its hits with the volume of the previous one.', type: 'integer', minimum: 1, maximum: 8, default: 3 },
        sun_azimuth: { description: 'Sun direction around Y, degrees.', type: 'number', minimum: 0, maximum: 360, default: 40 },
        sun_elevation: { description: 'Sun height above the horizon, degrees.', type: 'number', minimum: -10, maximum: 90, default: 45 },
        sun_intensity: { description: 'Sun irradiance on a surface facing it.', type: 'number', minimum: 0, maximum: 20, default: 8 },
        sky_intensity: { description: 'Sky radiance scale (blue zenith to warm horizon).', type: 'number', minimum: 0, maximum: 4, default: 1 },
        ground: { description: 'Radiance below the horizon, as a ground albedo.', type: 'number', minimum: 0, maximum: 1, default: 0.3 },
        albedo: { description: 'Scale on each material\'s base colour for the bounces (capped at 0.95).', type: 'number', minimum: 0, maximum: 1, default: 0.8 },
      },
    },
  },

  async run({ input, options: o, step, log }) {
    const { doc } = await loadGltf(input)
    const { vol, stats } = await bakeVolume(gather(doc, o.albedo), o, step, log)
    const layout = {
      ...vol.layout,
      probe: 'index x + nx·(y + ny·z) at origin + (x, y, z)·spacing + offset; tile at column index mod nx·ny, row index div nx·ny',
      octahedral: '+Y at the tile centre, −Y at its corners: u = x / (|x|+|y|+|z|), v = z / (…), folded below the horizon',
      irradiance: { file: 'probes.irradiance.f32.bin', size: atlasSize(vol.layout, IRR), tile: IRR + 2, interior: IRR, texel: 'RGBA f32: E/π (diffuse radiance = albedo × value), A = 1' },
      depth: { file: 'probes.depth.f32.bin', size: atlasSize(vol.layout, DEP), tile: DEP + 2, interior: DEP, texel: 'RG f32: mean and mean² of the hit distance / maxDistance' },
      probes: { file: 'probes.data.f32.bin', size: [vol.layout.counts[0] * vol.layout.counts[1], vol.layout.counts[2]], texel: 'RGBA f32: relocation offset xyz (world), 1 active / 0 inactive' },
      border: '1 texel, the octahedral wrap (RTXGI copy rules), so bilinear filtering is seamless',
      sampling: 'probes.wgsl (WGSL) or probes.tsl.ts (three.js TSL): 8 probes, trilinear × smooth backface × Chebyshev visibility',
    }
    const files: Record<string, Uint8Array> = {
      'probes.irradiance.f32.bin': new Uint8Array(vol.irradiance.buffer),
      'probes.depth.f32.bin': new Uint8Array(vol.depth.buffer),
      'probes.data.f32.bin': new Uint8Array(vol.probes.buffer),
      'probes.json': new TextEncoder().encode(JSON.stringify(layout, null, 2)),
      'probes.wgsl': new TextEncoder().encode(SAMPLE.trimStart()),
      'probes.tsl.ts': new TextEncoder().encode(tsl),
    }
    await step(1)
    return { data: { ...stats, counts: vol.layout.counts, spacing: vol.layout.spacing, rays: o.rays, bounces: o.bounces, layout: 'probes.json', files: Object.keys(files) }, files }
  },
} satisfies WebModule

/** A bake's volume read back from its output files. */
export async function loadVolume(url: (file: string) => string): Promise<Volume> {
  const layout = await (await fetch(url('probes.json'))).json()
  const [irradiance, depth, probes] = await Promise.all([layout.irradiance.file, layout.depth.file, layout.probes.file].map(async f => new Float32Array(await (await fetch(url(f))).arrayBuffer())))
  return { layout, irradiance, depth, probes }
}
