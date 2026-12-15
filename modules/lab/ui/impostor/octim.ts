// Port of octim-baker's Python core (grid, pixels, glb, check) for OCTIM_octahedral_impostor v1: https://github.com/Merlinryr/octim-baker/blob/main/spec/README.md
import type { Pixels } from '../../../../src/utils/pixels'
import { dispatchAll, gpu, read, storage } from '../../../../src/utils/gpu'
import { FLOOD, SEED } from '../sdf/bake'
import { jfaSteps } from '../sdf/jfa'

export const EXT = 'OCTIM_octahedral_impostor'
export type Layout = 'hemi' | 'full'
export type V3 = [number, number, number]
const EDGE_ALPHA = 0.3 // §5: coverage that counts for strips and silhouette
const ROWS = 8
const sgn = (x: number) => (x >= 0 ? 1 : -1)
export const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)
export const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const norm = (v: V3): V3 => {
  const l = Math.hypot(...v)
  return [v[0] / l, v[1] / l, v[2] / l]
}
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** §3.1: direction (centre → camera) of cell (i, j). */
export function cellToDir(i: number, j: number, n: number, layout: Layout): V3 {
  const ex = (i / (n - 1)) * 2 - 1
  const ey = (j / (n - 1)) * 2 - 1
  let [px, py] = layout === 'hemi' ? [(ex + ey) / 2, (ex - ey) / 2] : [ex, ey]
  const pz = 1 - Math.abs(px) - Math.abs(py)
  if (layout === 'full' && pz < 0) [px, py] = [(1 - Math.abs(ey)) * sgn(ex), (1 - Math.abs(ex)) * sgn(ey)]
  return norm([px, pz, -py])
}

/** §3.2: continuous grid point in [0, N-1]² of a unit direction. */
export function dirToGrid(d: V3, n: number, layout: Layout): [number, number] {
  const [ax, ay] = [d[0], -d[2]]
  let q: [number, number]
  if (layout === 'hemi') {
    const s = Math.max(Math.abs(ax) + Math.abs(ay) + Math.max(d[1], 0), 1e-8)
    q = [(ax + ay) / s, (ax - ay) / s]
  }
  else {
    const s = Math.abs(ax) + Math.abs(ay) + Math.abs(d[1])
    q = [ax / s, ay / s]
    if (d[1] < 0) q = [(1 - Math.abs(q[1])) * sgn(q[0]), (1 - Math.abs(q[0])) * sgn(q[1])]
  }
  return [(q[0] * 0.5 + 0.5) * (n - 1), (q[1] * 0.5 + 0.5) * (n - 1)]
}

/** §3.3: image right and up of a view. */
export function frameBasis(f: V3): [V3, V3] {
  const c = cross([0, 1, 0], f)
  const r = Math.hypot(...c) < 1e-6 ? [1, 0, 0] as V3 : norm(c)
  return [r, cross(f, r)]
}

/** grid.bounding_sphere: bbox center, radius to the farthest point. points: xyz triples in glTF axes. */
export function boundingSphere(p: ArrayLike<number>) {
  const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) [lo[k], hi[k]] = [Math.min(lo[k], p[i + k]), Math.max(hi[k], p[i + k])]
  const center = lo.map((v, k) => (v + hi[k]) / 2) as V3
  let r2 = 0
  for (let i = 0; i < p.length; i += 3) r2 = Math.max(r2, (p[i] - center[0]) ** 2 + (p[i + 1] - center[1]) ** 2 + (p[i + 2] - center[2]) ** 2)
  return { center, radius: Math.sqrt(r2) }
}

/** grid.views: orthographic bake camera per cell, at center + 2R·direction looking along -direction, ortho width and height 2R.
 *  Rendered distance z then maps to spec depth as (z - R) / 2R. */
export function views(grid: number, layout: Layout, radius: number, center: V3) {
  return Array.from({ length: grid * grid }, (_, k) => {
    const [i, j] = [k % grid, Math.floor(k / grid)]
    const f = cellToDir(i, j, grid, layout)
    const [right, up] = frameBasis(f)
    return { i, j, direction: f, right, up, position: center.map((c, q) => c + f[q] * 2 * radius) as V3, orthoSize: 2 * radius }
  })
}

/** §5-§6 for one S×S cell from its 8-bit alpha (top row first): strip words [L, R] and silhouette radius. */
export function stripsAndSilhouette(a8: ArrayLike<number>, s: number) {
  const band = s / ROWS
  const inside = (x: number, y: number) => a8[y * s + x] / 255 > EDGE_ALPHA
  let left = 0
  let right = 0
  let dmax = -1
  for (let row = 0; row < ROWS; row++) { // row 0 = bottom
    let x0 = s
    let x1 = -1
    for (let y = s - (row + 1) * band; y < s - row * band; y++) {
      for (let x = 0; x < s; x++) {
        if (!inside(x, y)) continue
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        dmax = Math.max(dmax, Math.hypot((x + 0.5) / s - 0.5, (y + 0.5) / s - 0.5))
      }
    }
    let [ql, qr] = [15, 0]
    if (x1 >= 0) {
      ql = Math.min(15, Math.max(0, Math.floor((x0 / s) * 32)))
      qr = Math.min(32, Math.max(17, Math.ceil(((x1 + 1) / s) * 32))) - 17
      if (ql === 15 && qr === 0) ql = 14
    }
    left |= ql << (4 * row)
    right |= qr << (4 * row)
  }
  return { left: left >>> 0, right: right >>> 0, silhouette: dmax < 0 ? 0 : Math.ceil(dmax * s + 1) / s }
}

/** [left, right] per row in cell units, or null for an empty row; row 0 = bottom. */
export const decodeStrips = (left: number, right: number) => Array.from({ length: ROWS }, (_, r) => {
  const [ql, qr] = [(left >>> (4 * r)) & 15, (right >>> (4 * r)) & 15]
  return ql === 15 && qr === 0 ? null : [ql / 32, (qr + 17) / 32] as const
})

/** §4.4 push-pull: unknown texels take coverage-weighted averages of the known ones, coarse to fine. In place. */
export function smoothFill(v: Float32Array, known: Uint8Array, s: number, c: number) {
  if (!known.includes(1)) return
  let n = 2 ** Math.ceil(Math.log2(s))
  let a = new Float64Array(n * n * c)
  let w = new Float64Array(n * n)
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      if (!known[y * s + x]) continue
      w[y * n + x] = 1
      for (let k = 0; k < c; k++) a[(y * n + x) * c + k] = v[(y * s + x) * c + k]
    }
  }
  const levels: [Float64Array, Float64Array, number][] = [[a, w, n]]
  while (n > 1) {
    const m = n / 2
    const [na, nw] = [new Float64Array(m * m * c), new Float64Array(m * m)]
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const o = (y >> 1) * m + (x >> 1)
        nw[o] += w[y * n + x]
        for (let k = 0; k < c; k++) na[o * c + k] += a[(y * n + x) * c + k]
      }
    }
    levels.push([a = na, w = nw, n = m])
  }
  let fill = new Float64Array(c)
  for (let k = 0; k < c; k++) fill[k] = a[k] / w[0]
  for (let l = levels.length - 2; l >= 0; l--) {
    const [la, lw, ln] = levels[l]
    const f = new Float64Array(ln * ln * c)
    for (let y = 0; y < ln; y++) {
      for (let x = 0; x < ln; x++) {
        const o = y * ln + x
        const up = ((y >> 1) * (ln / 2) + (x >> 1)) * c
        for (let k = 0; k < c; k++) f[o * c + k] = lw[o] > 0 ? la[o * c + k] / lw[o] : fill[up + k]
      }
    }
    fill = f
  }
  const fn = levels[0][2]
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) if (!known[y * s + x]) for (let k = 0; k < c; k++) v[(y * s + x) * c + k] = fill[(y * fn + x) * c + k]
}

/** §4.4 depth: each unknown texel copies its nearest known texel (jump flooding). In place. */
export function nearestFill(v: Float32Array, known: Uint8Array, s: number) {
  const FAR = 1 << 30
  const [sx, sy] = [new Int32Array(s * s), new Int32Array(s * s)] // nearest known texel's coordinates
  const dist = Int32Array.from(known, k => (k ? 0 : FAR))
  for (let i = 0; i < s * s; i++) [sx[i], sy[i]] = [i % s, (i / s) | 0]
  for (const k of jfaSteps(s, s)) {
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const i = y * s + x
        for (let dy = -k; dy <= k; dy += k) {
          const ny = y + dy
          if (ny < 0 || ny >= s) continue
          for (let dx = -k; dx <= k; dx += k) {
            const nx = x + dx
            if (nx < 0 || nx >= s) continue
            const n = ny * s + nx
            if (dist[n] === FAR) continue
            const ex = sx[n] - x
            const ey = sy[n] - y
            const d = ex * ex + ey * ey
            if (d < dist[i]) {
              sx[i] = sx[n]
              sy[i] = sy[n]
              dist[i] = d
            }
          }
        }
      }
    }
  }
  for (let i = 0; i < s * s; i++) if (!known[i] && dist[i] < FAR) v[i] = v[sy[i] * s + sx[i]]
}

/** nearestFill on the GPU: the sdf module's jump flood, known texels as the inside seeds. In place. */
export async function nearestFillGpu(v: Float32Array, known: Uint8Array, s: number) {
  const d = await gpu()
  const bufs = [storage(d, s * s * 16), storage(d, s * s * 16), storage(d, Float32Array.from(known))]
  const [a, b, m] = bufs
  const steps = jfaSteps(s, s)
  try {
    await dispatchAll(d, [[SEED, [s, s, 0, 0], [m, a]], ...steps.map((k, i) => [FLOOD, [s, s, k, 0], i % 2 ? [b, a] : [a, b]] as [string, number[], GPUBuffer[]])], s, s)
    const seeds = new Float32Array(await read(d, steps.length % 2 ? b : a))
    for (let i = 0; i < s * s; i++) if (!known[i] && seeds[i * 4] >= 0) v[i] = v[seeds[i * 4 + 1] * s + seeds[i * 4]]
  }
  finally {
    bufs.forEach(x => x.destroy())
  }
}

export interface Atlas { grid: number, cell: number, layout: Layout, radius: number, center: V3, cutoff: number, albedo: Pixels, normalDepth: Pixels, words: Uint32Array, silhouette: Float32Array, added: Uint8Array }

const px = (w: number): Pixels => ({ data: new Uint8ClampedArray(w * w * 4), width: w, height: w })

/** Baker.__init__: empty atlases for grid × grid views of cell × cell texels. */
export function atlas(o: Omit<Atlas, 'albedo' | 'normalDepth' | 'words' | 'silhouette' | 'added'>): Atlas {
  if (!(Number.isInteger(o.grid) && o.grid >= 2)) throw new Error(`grid must be an integer >= 2, got ${o.grid}`)
  if (!(Number.isInteger(o.cell) && o.cell >= 8 && o.cell % 8 === 0)) throw new Error(`cell must be a positive multiple of 8, got ${o.cell}`)
  if (o.layout !== 'hemi' && o.layout !== 'full') throw new Error(`layout must be 'hemi' or 'full', got ${o.layout}`)
  if (!(o.radius > 0)) throw new Error(`radius must be > 0, got ${o.radius}`)
  if (!(o.cutoff > EDGE_ALPHA && o.cutoff <= 1)) throw new Error(`alpha_cutoff must be in (${EDGE_ALPHA}, 1], got ${o.cutoff}`)
  const w = o.grid * o.cell
  return { ...o, albedo: px(w), normalDepth: px(w), words: new Uint32Array(o.grid ** 2 * 2), silhouette: new Float32Array(o.grid ** 2), added: new Uint8Array(o.grid ** 2) }
}

/** Baker.add_view: color (S·S·3) linear RGB, alpha (S·S) coverage, normal (S·S·3) object-space, distance (S·S) from the camera plane.
 *  Texels with alpha 0, or a distance that is not finite or beyond the capture sphere, are filled from the valid ones. */
export async function addView(a: Atlas, i: number, j: number, color: Float32Array, alpha: Float32Array, normal: Float32Array, distance: Float32Array, premultiplied = false, depthFill: (v: Float32Array, known: Uint8Array, s: number) => void | Promise<void> = nearestFill) {
  const s = a.cell
  if (!(i >= 0 && i < a.grid && j >= 0 && j < a.grid)) throw new Error(`view (${i}, ${j}) is outside the ${a.grid}x${a.grid} grid`)
  for (const [nm, arr, len] of [['color', color, s * s * 3], ['alpha', alpha, s * s], ['normal', normal, s * s * 3], ['distance', distance, s * s]] as const)
    if (arr.length !== len) throw new Error(`view (${i}, ${j}): ${nm} has ${arr.length} values, expected ${len}`)
  alpha = alpha.map(x => Math.min(1, Math.max(0, x)))
  if (premultiplied) color = color.map((c, k) => (alpha[(k / 3) | 0] > 1e-6 ? c / Math.max(alpha[(k / 3) | 0], 1e-6) : 0))
  const depth = distance.map(d => (d - a.radius) / (2 * a.radius))
  // renderers may report background depth on partly covered edge texels: beyond the back of the capture sphere is missing
  const known = Uint8Array.from(alpha, (x, t) => +(x > 0 && Number.isFinite(distance[t]) && distance[t] <= 3.01 * a.radius))
  if (known.includes(1)) { // color and normals: smooth (compresses well); depth: nearest, continuous at the outline
    smoothFill(color, known, s, 3)
    smoothFill(normal, known, s, 3)
    await depthFill(depth, known, s)
  }
  else {
    depth.fill(0.5) // §4.4: empty cell
  }
  const a8 = Uint8Array.from(alpha, x => Math.round(x * 255))
  const w = a.grid * s
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const t = y * s + x
      const o = (((a.grid - 1 - j) * s + y) * w + i * s + x) * 4 // §4.1: j = 0 is the bottom row of the image
      const inv = 1 / Math.max(Math.hypot(normal[t * 3], normal[t * 3 + 1], normal[t * 3 + 2]), 1e-6)
      for (let k = 0; k < 3; k++) {
        a.albedo.data[o + k] = Math.round(toSrgb(Math.min(1, Math.max(0, color[t * 3 + k]))) * 255)
        a.normalDepth.data[o + k] = Math.round((normal[t * 3 + k] * inv * 0.5 + 0.5) * 255)
      }
      a.albedo.data[o + 3] = a8[t]
      a.normalDepth.data[o + 3] = Math.round(Math.min(1, Math.max(0, depth[t])) * 255)
    }
  }
  const k = j * a.grid + i
  const st = stripsAndSilhouette(a8, s)
  a.words.set([st.left, st.right], k * 2)
  a.silhouette[k] = st.silhouette
  a.added[k] = 1
}

/** pixels.half_res: 2×2 box of both atlases (never crosses cells), normals renormalized.
 *  shortcut: sRGB albedo is averaged as stored, slightly darker than a linear average; average in linear if it shows. */
export function halfRes(a: Atlas): Atlas {
  const W = a.grid * a.cell
  const h = W / 2
  const box = (src: Pixels, out: Pixels, nrm: boolean) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < h; x++) {
        const v = [0, 1, 2, 3].map(c => [0, 1, 2, 3].reduce((sum, q) => sum + src.data[((2 * y + (q >> 1)) * W + 2 * x + (q & 1)) * 4 + c], 0) / 4)
        if (nrm) {
          const n = v.slice(0, 3).map(c => c / 127.5 - 1)
          const l = Math.max(Math.hypot(...n), 1e-6)
          n.forEach((c, k) => (v[k] = (c / l * 0.5 + 0.5) * 255))
        }
        out.data.set(v.map(c => Math.min(255, Math.max(0, Math.round(c)))), (y * h + x) * 4)
      }
    }
  }
  const out = { ...a, cell: a.cell / 2, albedo: px(h), normalDepth: px(h) }
  box(a.albedo, out.albedo, false)
  box(a.normalDepth, out.normalDepth, true)
  return out
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
const crc32 = (b: Uint8Array) => (b.reduce((c, x) => CRC[(c ^ x) & 255] ^ (c >>> 8), 0xFFFFFFFF) ^ 0xFFFFFFFF) >>> 0

/** Straight-alpha RGBA8 PNG (Sub filter, zlib). Not through a canvas: it would premultiply and erase the §4.4 fill under alpha 0. */
export async function png(p: Pixels) {
  const row = p.width * 4 + 1
  const raw = new Uint8Array(p.height * row)
  for (let y = 0; y < p.height; y++) {
    raw[y * row] = 1
    for (let i = 0; i < p.width * 4; i++) raw[y * row + 1 + i] = p.data[y * p.width * 4 + i] - (i >= 4 ? p.data[y * p.width * 4 + i - 4] : 0)
  }
  const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())
  const chunk = (tag: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length)
    const v = new DataView(out.buffer)
    v.setUint32(0, data.length)
    out.set(new TextEncoder().encode(tag), 4)
    out.set(data, 8)
    v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
    return out
  }
  const ihdr = new Uint8Array(13)
  new DataView(ihdr.buffer).setUint32(0, p.width)
  new DataView(ihdr.buffer).setUint32(4, p.height)
  ihdr.set([8, 6, 0, 0, 0], 8)
  return concat([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array())])
}

const concat = (parts: Uint8Array[], align = 1) => {
  const pad = (n: number) => Math.ceil(n / align) * align
  const out = new Uint8Array(parts.reduce((s, p) => s + pad(p.length), 0))
  parts.reduce((o, p) => (out.set(p, o), o + pad(p.length)), 0)
  return out
}

/** §7 strip card: 8 strips × 4 vertices; TEXCOORD_0 shows the fallback (front) cell. */
export function stripCard(radius: number, grid: number, layout: Layout) {
  const [fi, fj] = dirToGrid([0, 0, 1], grid, layout).map(g => Math.floor(g + 0.5))
  const [pos, uv, strip, idx] = [[], [], [], []] as number[][]
  for (let r = 0; r < ROWS; r++) {
    for (const [side, top] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const y = (r + top) / ROWS
      pos.push(radius * (2 * side - 1), radius * (2 * y - 1), 0)
      uv.push((fi + side) / grid, 1 - (fj + y) / grid)
      strip.push(side, 2 * r + top)
    }
    idx.push(4 * r, 4 * r + 1, 4 * r + 2, 4 * r, 4 * r + 2, 4 * r + 3)
  }
  return { pos: new Float32Array(pos), uv: new Float32Array(uv), strip: new Float32Array(strip), idx: new Uint16Array(idx) }
}

/** glb.write for v1 PNG: the whole impostor in one .glb; `images` are the encoded albedo and normalDepth atlases. */
export function writeGlb(a: Atlas, images: Uint8Array[], name = 'impostor') {
  const missing = a.added.filter(x => !x).length
  if (missing) throw new Error(`${missing} of ${a.added.length} views were never added`)
  const card = stripCard(a.radius, a.grid, a.layout)
  const bytes = (x: ArrayBufferView) => new Uint8Array(x.buffer, x.byteOffset, x.byteLength)
  const blobs: [Uint8Array, number?, object?][] = [
    [bytes(card.pos), 34962, { componentType: 5126, type: 'VEC3', count: 32, min: [-a.radius, -a.radius, 0], max: [a.radius, a.radius, 0] }],
    [bytes(card.uv), 34962, { componentType: 5126, type: 'VEC2', count: 32 }],
    [bytes(card.strip), 34962, { componentType: 5126, type: 'VEC2', count: 32 }],
    [bytes(card.idx), 34963, { componentType: 5123, type: 'SCALAR', count: card.idx.length }],
    [bytes(a.words), undefined, { componentType: 5123, type: 'VEC4', count: a.grid ** 2 }], // [L, R] u32 LE == u16 VEC4 (§5)
    [bytes(a.silhouette), undefined, { componentType: 5126, type: 'SCALAR', count: a.grid ** 2 }],
    ...images.map(b => [b] as [Uint8Array]),
  ]
  let offset = 0
  const bufferViews = blobs.map(([b, target]) => {
    const v = { buffer: 0, byteOffset: offset, byteLength: b.length, ...(target && { target }) }
    offset += Math.ceil(b.length / 4) * 4 // every bufferView 4-byte aligned (§5)
    return v
  })
  const accessors = blobs.flatMap(([, , acc], view) => (acc ? [{ bufferView: view, ...acc }] : []))
  const gltf = {
    asset: { version: '2.0', generator: 'octim' },
    extensionsUsed: [EXT],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0, translation: a.center }],
    meshes: [{
      name,
      primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1, _STRIP: 2 }, indices: 3, material: 0 }],
      extensions: { [EXT]: { version: 1, layout: a.layout, grid: a.grid, radius: a.radius, center: a.center, alphaCutoff: a.cutoff, albedo: { index: 0 }, normalDepth: { index: 1 }, strips: 4, silhouette: 5 } },
    }],
    materials: [{ name: `${name}_fallback`, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 }, alphaMode: 'MASK', alphaCutoff: a.cutoff, doubleSided: true }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    textures: images.map((_, k) => ({ sampler: 0, source: k })),
    images: images.map((_, k) => ({ bufferView: 6 + k, mimeType: 'image/png' })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: offset }],
  }
  const json = new TextEncoder().encode(JSON.stringify(gltf).padEnd(Math.ceil(JSON.stringify(gltf).length / 4) * 4, ' '))
  const bin = concat(blobs.map(b => b[0]), 4)
  const head = new Uint32Array([0x46546C67, 2, 28 + json.length + bin.length, json.length, 0x4E4F534A])
  return concat([bytes(head), json, bytes(new Uint32Array([bin.length, 0x004E4942])), bin])
}

function imageSize(b: Uint8Array, mime: string): [number, number] | undefined {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (mime === 'image/png' && b[0] === 137 && b[1] === 80) return [v.getUint32(16), v.getUint32(20)]
  if (mime === 'image/ktx2' && b[1] === 75 && b.length >= 28) return [v.getUint32(20, true), v.getUint32(24, true)]
}

/** check.inspect: validates a .glb against the spec (v1, and v2 pages) and reports its contents. */
export function check(glb: Uint8Array) {
  const errors: string[] = []
  const fail = (e: string) => ({ ok: false, errors: [e] })
  const v = new DataView(glb.buffer, glb.byteOffset, glb.byteLength)
  if (glb.length < 20 || v.getUint32(0, true) !== 0x46546C67) return fail('not a GLB file')
  if (v.getUint32(4, true) !== 2 || v.getUint32(8, true) > glb.length) return fail('unsupported GLB version or truncated file')
  const jlen = v.getUint32(12, true)
  if (v.getUint32(16, true) !== 0x4E4F534A) return fail('first GLB chunk is not JSON')
  const g = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jlen)))
  const bin = glb.subarray(28 + jlen, 28 + jlen + (28 + jlen <= glb.length ? v.getUint32(20 + jlen, true) : 0))
  const meshes = (g.meshes ?? []).filter((m: any) => m.extensions?.[EXT])
  if (meshes.length !== 1) return fail(`expected 1 mesh with ${EXT}, found ${meshes.length}`)
  const mesh = meshes[0]
  const e = mesh.extensions[EXT]
  const missing = ['version', 'layout', 'grid', 'radius', 'center', 'albedo', 'normalDepth', 'strips', 'silhouette'].filter(k => !(k in e))
  if (missing.length) return fail(`extension misses ${missing}`)
  if (e.version > 2) return fail(`version ${e.version} is newer than 2`)
  const v2 = e.version >= 2
  if (v2 !== 'depth' in e) errors.push(`version ${e.version} ${v2 ? 'needs' : 'cannot have'} a depth atlas`)
  let n = e.grid
  const cutoff = e.alphaCutoff ?? 0.5
  if (!['hemi', 'full'].includes(e.layout)) errors.push(`layout ${e.layout} is not 'hemi' or 'full'`)
  if (!(Number.isInteger(n) && n >= 2)) errors.push(`grid ${n} is not an integer >= 2`), n = 2
  if (!(e.radius > 0)) errors.push('radius must be > 0')
  if (!(cutoff > EDGE_ALPHA && cutoff <= 1)) errors.push(`alphaCutoff ${cutoff} must be above ${EDGE_ALPHA}`)
  if (mesh.primitives?.length !== 1) errors.push('the extension mesh must have exactly 1 primitive')
  else if (!mesh.primitives[0].attributes?._STRIP) errors.push('primitive has no _STRIP attribute')
  const accessor = (i: number, type: number, kind: string) => {
    const acc = g.accessors[i]
    if (acc.componentType !== type || acc.type !== kind || acc.count !== n * n) return void errors.push(`accessor ${i}: expected ${type} ${kind} x${n * n}`)
    const start = (g.bufferViews[acc.bufferView].byteOffset ?? 0) + (acc.byteOffset ?? 0)
    if (start % 4) return void errors.push(`accessor ${i}: data must start at a multiple of 4 bytes`)
    return start
  }
  const stripsAt = accessor(e.strips, 5123, 'VEC4')
  const silAt = accessor(e.silhouette, 5126, 'SCALAR')
  let cells = v2 ? e.pageCells : n
  if ('pageCells' in e && !v2) errors.push('pageCells needs version 2')
  if (v2 && !(Number.isInteger(cells) && cells >= 1 && cells <= n)) errors.push(`pageCells ${cells} must be an integer in [1, grid]`), cells = n
  const count = Math.ceil(n / cells) ** 2
  const sizes = new Set<string>()
  const images: Record<string, { mimeType: string, size?: [number, number], pages: number }> = {}
  for (const key of ['albedo', 'normalDepth', 'depth'].filter(k => k in e)) {
    const infos = v2 ? e[key] : [e[key]]
    if (!Array.isArray(infos) || infos.length !== count) {
      errors.push(`${key}: expected ${v2 ? 'a list of ' : ''}${count} page(s)`)
      continue
    }
    for (const info of infos) {
      const tex = g.textures[info.index]
      const img = g.images[tex.source ?? Object.values<any>(tex.extensions ?? {}).find(x => 'source' in x)?.source]
      const view = g.bufferViews[img.bufferView]
      const size = imageSize(bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength), img.mimeType)
      sizes.add(String(size))
      if (img.mimeType === 'image/ktx2' && !v2) errors.push(`${key}: KTX2 atlases need version 2 (separate depth atlas)`)
      if (img.mimeType === 'image/jpeg') errors.push(`${key}: JPEG must not be used`)
      images[key] = { mimeType: img.mimeType, size, pages: infos.length }
    }
  }
  const [w, h] = [...sizes][0]?.split(',').map(Number) ?? []
  if (sizes.has('undefined')) errors.push('image size unreadable')
  else if (sizes.size > 1) errors.push(`all atlas pages must have one size, got ${[...sizes].join(' | ')}`)
  else if (sizes.size && (w !== h || w % cells || (w / cells) % 8)) errors.push(`pages of ${w}x${h} are not square with a cell size that is a multiple of 8`)
  const report = { ok: false, errors, params: { version: e.version, layout: e.layout, grid: e.grid, radius: e.radius, center: e.center, alphaCutoff: cutoff }, images, strip_area: undefined as undefined | { mean: number, min: number, max: number }, silhouette: undefined as undefined | { min: number, max: number } }
  if (stripsAt !== undefined) {
    const words = new Uint32Array(bin.slice(stripsAt, stripsAt + n * n * 8).buffer)
    const area = Array.from({ length: n * n }, (_, k) => decodeStrips(words[k * 2], words[k * 2 + 1]).reduce((s, r) => s + (r ? r[1] - r[0] : 0), 0) / ROWS)
    report.strip_area = { mean: area.reduce((s, x) => s + x, 0) / area.length, min: Math.min(...area), max: Math.max(...area) }
  }
  if (silAt !== undefined) {
    const sil = new Float32Array(bin.slice(silAt, silAt + n * n * 4).buffer)
    report.silhouette = { min: Math.min(...sil), max: Math.max(...sil) }
  }
  report.ok = !errors.length
  return report
}
