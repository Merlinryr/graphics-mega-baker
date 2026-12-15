import { buildBvh } from '../../../../src/utils/bvh'
import { BVH_TRACE } from '../../../../src/utils/bvhTrace'
import { loadGltf, sceneNodes } from '../../../../src/utils/gltfIo'
import { dispatch, gpu, read, sliced, storage } from '../../../../src/utils/gpu'
import type { WebModule } from '../../../../src/utils/webModules'
import { rng } from '../bluenoise/vnc'
import { drive } from '../directional/bake'
import { gather } from '../directional/scene'
import { bounds, cellCount, grid, markNear, pack, visible } from './grid'
import { occluders } from './proxies'

// mode 0: x = ray of this slice, y = cell; each ray starts at a fresh random point of the cell, in a random direction.
// mode 1: the reference "ID render": a 6 × res² cube of rays from one point, flags in vis[object].
const PVS = /* wgsl */`
struct P { lx: f32, ly: f32, lz: f32, size: f32, nx: f32, ny: f32, nz: f32, objs: f32, first: f32, count: f32, seed: f32, mode: f32, px: f32, py: f32, pz: f32, res: f32 }
@group(0) @binding(0) var<uniform> p: P;
${BVH_TRACE}
@group(0) @binding(3) var<storage, read> obj: array<u32>;
@group(0) @binding(4) var<storage, read_write> vis: array<u32>;
const PI = 3.14159265;
fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn rnd(s: ptr<function, u32>) -> f32 { *s = pcg(*s); return f32(*s >> 8u) / 16777216.0; }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  if (p.mode > 0.5) {
    let r = u32(p.res);
    if (g.x >= 6u * r * r || g.y > 0u) { return; }
    let f = g.x / (r * r);
    let t = g.x % (r * r);
    let a = (f32(t % r) + 0.5) / p.res * 2.0 - 1.0;
    let b = (f32(t / r) + 0.5) / p.res * 2.0 - 1.0;
    let s = select(-1.0, 1.0, f % 2u == 0u);
    let d = select(select(vec3f(a, b, s), vec3f(a, s, b), f / 2u == 1u), vec3f(s, a, b), f / 2u == 0u);
    let h = trace(vec3f(p.px, p.py, p.pz), normalize(d), 1e30);
    if (h.x < 1e30) { vis[obj[u32(h.y)]] = 1u; }
    return;
  }
  let n = vec3u(u32(p.nx), u32(p.ny), u32(p.nz));
  if (g.x >= u32(p.count) || g.y >= n.x * n.y * n.z) { return; }
  let c = g.y;
  let ijk = vec3f(f32(c % n.x), f32((c / n.x) % n.y), f32(c / (n.x * n.y)));
  var s = pcg(pcg(g.x + u32(p.first)) ^ pcg(c * 0x9E3779B9u + u32(p.seed)));
  let o = vec3f(p.lx, p.ly, p.lz) + (ijk + vec3f(rnd(&s), rnd(&s), rnd(&s))) * p.size;
  let z = 1.0 - 2.0 * rnd(&s);
  let phi = 2.0 * PI * rnd(&s);
  let rr = sqrt(max(0.0, 1.0 - z * z));
  let h = trace(o, vec3f(rr * cos(phi), rr * sin(phi), z), 1e30);
  if (h.x < 1e30) { vis[c * u32(p.objs) + obj[u32(h.y)]] = 1u; }
}`

export default {
  info: {
    id: 'visibility',
    inputs: ['glb', 'gltf'],
    outputs: ['bin', 'json', 'glb'],
    options: {
      properties: {
        cells: { type: 'integer', minimum: 1, maximum: 64, default: 8, description: 'Cells along the scene\'s longest side; cells are cubes.' },
        rays: { type: 'integer', minimum: 256, maximum: 1048576, default: 32768, description: 'Rays per cell, each from a random point of the cell. Raise it when the check misses objects.' },
        margin: { type: 'number', minimum: 0, maximum: 4, default: 0.5, description: 'Objects whose box comes within this many cells are always visible (the camera may be inside them).' },
        checks: { type: 'integer', minimum: 0, maximum: 256, default: 16, description: 'Reference renders (ID cube maps from random points) that must see nothing outside their cell\'s set.' },
        occluder_size: { type: 'number', minimum: 0, maximum: 1, default: 0.15, description: 'Objects at least this fraction of the scene\'s size get an occluder proxy.' },
        occluder_ratio: { type: 'number', minimum: 0.01, maximum: 1, default: 0.1, description: 'Triangles kept in each proxy.' },
        seed: { type: 'integer', default: 1 },
      },
    },
  },

  async run({ input, options: o, step, log }) {
    const { io, doc } = await loadGltf(input)
    // objects = mesh nodes (one draw each, instances included), in scene order
    // shortcut: one scene walk per object (quadratic in nodes); walk once if scenes reach thousands of nodes
    const objs = sceneNodes(doc).map(node => ({ node, tris: gather(doc, n => n === node).tris })).filter(x => x.tris.length)
    if (!objs.length) throw new Error('no triangles in the scene')
    const all = new Float32Array(objs.reduce((n, x) => n + x.tris.length, 0))
    const objOf = new Uint32Array(all.length / 9)
    let at = 0
    objs.forEach((x, i) => {
      all.set(x.tris, at)
      objOf.fill(i, at / 9, (at + x.tris.length) / 9)
      at += x.tris.length
      x.node.setExtras({ ...x.node.getExtras(), visibility: i })
    })
    const boxes = objs.map(x => bounds(x.tris))
    const { lo, hi } = bounds(all)
    const g = grid(lo, hi, o.cells)
    const cells = cellCount(g)
    const n = objs.length
    log(`${n} objects, ${all.length / 9} triangles, ${g.dims.join('×')} cells of ${g.size.toPrecision(3)}`)

    const bvh = await drive(buildBvh(all), step, 0.05)
    const d = await gpu()
    const bufs = [storage(d, bvh.nodes), storage(d, bvh.tris), storage(d, objOf.map((_, i) => objOf[bvh.order[i]])), storage(d, cells * n * 4)]
    const params = (mode: number, first: number, count: number, pt = [0, 0, 0], res = 0) => [...g.min, g.size, ...g.dims, n, first, count, o.seed, mode, ...pt, res]
    const flags = new Uint32Array(cells * n)
    let ms: number
    let packed: ReturnType<typeof pack>
    const checks: { cell: number, missed: number[] }[] = []
    try {
      ms = await sliced(o.rays, Math.max(64, Math.floor(2 ** 20 / cells)), (first, count) => dispatch(d, PVS, params(0, first, count), bufs, count, cells), p => step(0.05 + p * 0.75))
      flags.set(new Uint32Array(await read(d, bufs[3])))
      markNear(g, boxes, o.margin, flags)
      packed = pack(flags, cells, n)
      const { bits, words } = packed
      // V1: a reference render from a fresh point must see nothing outside its cell's set
      const r = rng(o.seed + 7919)
      const res = 128
      for (let k = 0; k < o.checks; k++) {
        const ijk = g.dims.map(v => Math.floor(r() * v))
        const pt = ijk.map((v, a) => g.min[a] + (v + r()) * g.size)
        const cell = ijk[0] + g.dims[0] * (ijk[1] + g.dims[1] * ijk[2])
        const ref = storage(d, Math.max(4, n * 4))
        try {
          await dispatch(d, PVS, params(1, 0, 0, pt, res), [bufs[0], bufs[1], bufs[2], ref], 6 * res * res)
          const seen = new Uint32Array(await read(d, ref))
          checks.push({ cell, missed: [...seen.keys()].filter(i => i < n && seen[i] && !visible(bits, words, cell, i)) })
        }
        finally {
          ref.destroy()
        }
        await step(0.8 + 0.1 * (k + 1) / o.checks)
      }
    }
    finally {
      bufs.forEach(b => b.destroy())
    }
    const { bits, words } = packed
    const counts = Array.from({ length: cells }, (_, c) => flags.subarray(c * n, (c + 1) * n).reduce((s, v) => s + v, 0))
    const missed = checks.reduce((s, c) => s + c.missed.length, 0)
    if (missed) log(`check: ${missed} objects seen by a reference render but missing from the PVS; raise rays`)

    // R2: occluder proxies of the big objects
    const span = Math.max(...hi.map((v, k) => v - lo[k]))
    const big = new Set(objs.filter((_, i) => Math.max(...boxes[i].hi.map((v, k) => v - boxes[i].lo[k])) >= o.occluder_size * span).map(x => x.node))
    const proxy = await occluders(doc, big, o.occluder_ratio)
    await step(0.95)

    const meta = {
      min: g.min, size: g.size, dims: g.dims, words,
      cell: 'x + dims[0] · (y + dims[1] · z); a cell spans min + [x, x + 1) · size per axis. Outside the grid nothing was sampled: draw everything',
      pvs: 'pvs.bin: u32 words[cells][words], object o visible from cell c = bit o % 32 of words[c][o / 32]',
      objects: objs.map((x, i) => ({ id: i, name: x.node.getName() })),
      ids: 'visibility.glb: the input with extras.visibility = object id on every object node',
    }
    const files = {
      'pvs.bin': new Uint8Array(bits.buffer),
      'visibility.json': new TextEncoder().encode(JSON.stringify(meta, null, 2)),
      'visibility.glb': await io.writeBinary(doc),
      'occluders.glb': await io.writeBinary(proxy.doc),
    }
    await step(1)
    return {
      data: {
        objects: n,
        cells,
        dims: g.dims,
        rays: o.rays,
        gpu_ms: +ms.toFixed(1),
        visible: { mean: +(counts.reduce((a, b) => a + b, 0) / cells / n).toFixed(3), min: Math.min(...counts), max: Math.max(...counts) },
        check: { renders: checks.length, missed, cells: checks.filter(c => c.missed.length).map(c => c.cell) },
        occluders: { objects: big.size, triangles: proxy.triangles },
        files: Object.keys(files),
      },
      files,
    }
  },
} satisfies WebModule
