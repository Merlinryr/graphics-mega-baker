import { MeshoptClusterizer as Clu, MeshoptSimplifier as Simp } from 'meshoptimizer'
import { TorusKnotGeometry } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

/** Words per cluster: 112 bytes, a multiple of 16 so the cluster array binds as a WGSL `array<Cluster>`. */
export const STRIDE = 28
/** Word offsets in a cluster; u32 at 0–3 and `level`, f32 elsewhere. `self`/`parent` are LOD spheres (xyz, radius). */
export const C = { vertexOffset: 0, vertexCount: 1, triangleOffset: 2, triangleCount: 3, center: 4, radius: 7, apex: 8, cutoff: 11, axis: 12, level: 15, self: 16, parent: 20, selfError: 24, parentError: 25 } as const

/** The byte layout of meshlets.bin, written into meshlets.json. */
export const LAYOUT = {
  endianness: 'little',
  alignment: 'each section starts on 4 bytes; offsets in `primitives[i].<section>`',
  sections: {
    positions: 'f32 x, y, z per vertex: the primitive POSITION, in the vertex order of meshlets.glb',
    clusters: `${STRIDE * 4} bytes per cluster (fields below), source (level 0) clusters first`,
    vertices: 'u32 per meshlet vertex: index into the primitive vertices',
    triangles: 'u8 a, b, c per triangle: index into the cluster vertices (vertices[vertexOffset + a])',
  },
  cluster: {
    vertexOffset: 'u32 @0 (byte 0): first entry in vertices',
    vertexCount: 'u32 @4',
    triangleOffset: 'u32 @8: first byte in triangles',
    triangleCount: 'u32 @12',
    center: 'f32 x3 @16: bounding sphere',
    radius: 'f32 @28',
    coneApex: 'f32 x3 @32',
    coneCutoff: 'f32 @44: backface-culled when dot(normalize(coneApex - eye), coneAxis) >= coneCutoff',
    coneAxis: 'f32 x3 @48',
    level: 'u32 @60: DAG level, 0 = source triangles',
    selfSphere: 'f32 x4 @64: LOD sphere (x, y, z, radius) of the simplification that made this cluster',
    parentSphere: 'f32 x4 @80: LOD sphere of the group that replaces it',
    selfError: 'f32 @96: mesh units, 0 at level 0',
    parentError: 'f32 @100: mesh units, +inf at the roots',
    pad: '@104, 8 bytes',
  },
  cut: 'draw a cluster when project(selfSphere, selfError) <= t < project(parentSphere, parentError); project(s, e) = e / max(|s.xyz - eye| - s.radius, 1e-6) * (heightPx / 2) / tan(fovY / 2)',
}

export interface Dag { positions: Float32Array, clusters: Float32Array, ints: Uint32Array, vertices: Uint32Array, triangles: Uint8Array, lod0: number, levels: number }
export interface DagOptions { maxVertices: number, maxTriangles: number, coneWeight: number, group: number }

/**
 * Nanite-style cluster DAG after meshoptimizer's clusterlod: meshlets of the source, then rounds of
 * group neighbouring clusters → simplify each group to half with its border locked → re-split, until one cluster
 * is left or nothing simplifies. A group's error is ≥ its children's and its sphere bounds theirs, so the
 * projected error only grows towards the roots and every cut is crack-free.
 */
export async function buildDag(positions: Float32Array, indices: Uint32Array, o: DagOptions): Promise<Dag> {
  await Promise.all([Clu.ready, Simp.ready])
  const rows: number[] = []
  const verts: number[] = []
  const tris: number[] = []
  let levels = 1

  // appends the meshlets of idx over pos (local vertex i is global map[i]) with LOD sphere/error `self`
  function split(idx: Uint32Array, pos: Float32Array, map: Uint32Array | null, level: number, self: number[] | null) {
    const m = Clu.buildMeshlets(idx, pos, 3, o.maxVertices, o.maxTriangles, o.coneWeight)
    const bounds = Clu.computeMeshletBounds(m, pos, 3)
    const ids: number[] = []
    levels = Math.max(levels, level + 1)
    for (let i = 0; i < m.meshletCount; i++) {
      const [vo, to, vc, tc] = [m.meshlets[i * 4], m.meshlets[i * 4 + 1], m.meshlets[i * 4 + 2], m.meshlets[i * 4 + 3]]
      const b = bounds[i]
      ids.push(rows.length / STRIDE)
      rows.push(verts.length, vc, tris.length, tc, b.centerX, b.centerY, b.centerZ, b.radius, b.coneApexX, b.coneApexY, b.coneApexZ, b.coneCutoff, b.coneAxisX, b.coneAxisY, b.coneAxisZ, level,
        ...(self ? self.slice(0, 4) : [b.centerX, b.centerY, b.centerZ, b.radius]), 0, 0, 0, 0, self ? self[4] : 0, Infinity, 0, 0)
      for (let k = 0; k < vc; k++) verts.push(map ? map[m.vertices[vo + k]] : m.vertices[vo + k])
      for (let k = 0; k < tc * 3; k++) tris.push(m.triangles[to + k])
    }
    return ids
  }

  let pending = split(indices, positions, null, 0, null)
  const lod0 = pending.length
  const remap = Simp.generatePositionRemap(positions, 3)
  const local = new Int32Array(positions.length / 3).fill(-1)
  for (let level = 1; pending.length > 1 && level < 32; level++) {
    const next: number[] = []
    const stuck: number[] = []
    for (const g of partition(pending, rows, verts, tris, remap, o.group)) {
      let n = 0
      for (const c of g) n += rows[c * STRIDE + C.triangleCount] * 3
      const idx = new Uint32Array(n)
      const map: number[] = []
      n = 0
      for (const c of g) {
        const [vo, to, tc] = [rows[c * STRIDE], rows[c * STRIDE + 2], rows[c * STRIDE + 3]]
        for (let k = 0; k < tc * 3; k++) {
          const v = verts[vo + tris[to + k]]
          if (local[v] < 0) local[v] = map.push(v) - 1
          idx[n++] = local[v]
        }
      }
      // the group compacted to its own vertices: meshopt copies the whole vertex buffer on every call
      const pos = new Float32Array(map.length * 3)
      for (let i = 0; i < map.length; i++) {
        pos[i * 3] = positions[map[i] * 3]
        pos[i * 3 + 1] = positions[map[i] * 3 + 1]
        pos[i * 3 + 2] = positions[map[i] * 3 + 2]
        local[map[i]] = -1
      }
      const [s, err] = Simp.simplify(idx, pos, 3, Math.floor(idx.length / 6) * 3, 3.4e38, ['LockBorder', 'ErrorAbsolute'])
      if (s.length > idx.length * 0.85) {
        stuck.push(...g)
        continue
      }
      const centers = new Float32Array(g.length * 3)
      const radii = new Float32Array(g.length)
      let error = err
      g.forEach((c, i) => {
        const r = c * STRIDE
        for (let k = 0; k < 3; k++) centers[i * 3 + k] = rows[r + C.self + k]
        radii[i] = rows[r + C.self + 3]
        error = Math.max(error, rows[r + C.selfError])
      })
      const b = Clu.computeSphereBounds(centers, 3, radii, 1)
      const parent = [b.centerX, b.centerY, b.centerZ, b.radius * (1 + 1e-6)] // f32 rounding margin
      for (const c of g) {
        for (let k = 0; k < 4; k++) rows[c * STRIDE + C.parent + k] = parent[k]
        rows[c * STRIDE + C.parentError] = error
      }
      next.push(...split(s, pos, Uint32Array.from(map), level, [...parent, error]))
    }
    if (!next.length) break
    pending = [...next, ...stuck]
  }

  const clusters = new Float32Array(rows.length)
  const ints = new Uint32Array(clusters.buffer)
  for (let i = 0; i < rows.length; i++) {
    const w = i % STRIDE
    if (w < 4 || w === C.level) ints[i] = rows[i]
    else clusters[i] = rows[i]
  }
  return { positions, clusters, ints, vertices: Uint32Array.from(verts), triangles: Uint8Array.from(tris), lod0, levels }
}

/** Greedy partition into groups of up to `size` clusters, each grown through the neighbour sharing the most boundary edges with it. */
function partition(pending: number[], rows: number[], verts: number[], tris: number[], remap: Uint32Array, size: number) {
  const n = pending.length
  let q = 0
  for (const c of pending) q += rows[c * STRIDE + C.triangleCount] * 3
  const corner = new Uint32Array(q) // triangle corners as position ids, so UV seams still join
  const owner = new Uint32Array(q / 3)
  const start = new Uint32Array(remap.length + 1)
  q = 0
  pending.forEach((c, p) => {
    const [vo, to, tc] = [rows[c * STRIDE], rows[c * STRIDE + 2], rows[c * STRIDE + 3]]
    for (let k = 0; k < tc * 3; k++, q++) {
      corner[q] = remap[verts[vo + tris[to + k]]]
      start[corner[q] + 1]++
      owner[(q / 3) | 0] = p
    }
  })
  for (let v = 0; v < remap.length; v++) start[v + 1] += start[v]
  const fill = start.slice(0, -1)
  const incident = new Uint32Array(q) // vertex → triangles (CSR)
  for (let i = 0; i < q; i++) incident[fill[corner[i]]++] = (i / 3) | 0
  const adj = Array.from({ length: n }, () => new Map<number, number>())
  for (let t = 0; t < q / 3; t++) {
    for (let e = 0; e < 3; e++) {
      const [a, b] = [corner[t * 3 + e], corner[t * 3 + ((e + 1) % 3)]]
      for (let j = start[a]; j < start[a + 1]; j++) {
        const u = incident[j]
        if (owner[u] !== owner[t] && (corner[u * 3] === b || corner[u * 3 + 1] === b || corner[u * 3 + 2] === b))
          adj[owner[t]].set(owner[u], (adj[owner[t]].get(owner[u]) ?? 0) + 1)
      }
    }
  }
  const grouped = new Uint8Array(n)
  const groups: number[][] = []
  for (let seed = 0; seed < n; seed++) {
    if (grouped[seed]) continue
    const g: number[] = []
    const cand = new Map<number, number>()
    const add = (p: number) => {
      grouped[p] = 1
      g.push(p)
      cand.delete(p)
      for (const [d, w] of adj[p]) if (!grouped[d]) cand.set(d, (cand.get(d) ?? 0) + w)
    }
    add(seed)
    while (g.length < size && cand.size) {
      let best = -1
      let bw = 0
      for (const [d, w] of cand) if (w > bw) [best, bw] = [d, w]
      add(best)
    }
    groups.push(g.map(p => pending[p]))
  }
  return groups
}

/** Index buffer of the source clusters in order: the GLB re-export draws its triangles meshlet by meshlet. */
export function lod0Indices(d: Dag) {
  let n = 0
  for (let c = 0; c < d.lod0; c++) n += d.ints[c * STRIDE + C.triangleCount] * 3
  const out = new Uint32Array(n)
  n = 0
  for (let c = 0; c < d.lod0; c++) {
    const [vo, to, tc] = [d.ints[c * STRIDE], d.ints[c * STRIDE + 2], d.ints[c * STRIDE + 3]]
    for (let k = 0; k < tc * 3; k++) out[n++] = d.vertices[vo + d.triangles[to + k]]
  }
  return out
}

/** Screen-space error in pixels of the LOD sphere at word `at` (C.self or C.parent) with error `e`; k = (heightPx / 2) / tan(fovY / 2). */
function project(d: Dag, r: number, at: number, e: number, eye: ArrayLike<number>, k: number) {
  const f = d.clusters
  const dist = Math.hypot(f[r + at] - eye[0], f[r + at + 1] - eye[1], f[r + at + 2] - eye[2]) - f[r + at + 3]
  return e === 0 ? 0 : (e / Math.max(dist, 1e-6)) * k
}

/** The runtime LOD test: cluster c is in the cut for threshold t (pixels). */
export function inCut(d: Dag, c: number, eye: ArrayLike<number>, k: number, t: number) {
  const r = c * STRIDE
  return project(d, r, C.self, d.clusters[r + C.selfError], eye, k) <= t && project(d, r, C.parent, d.clusters[r + C.parentError], eye, k) > t
}

export const projected = (d: Dag, c: number, which: 'self' | 'parent', eye: ArrayLike<number>, k: number) =>
  project(d, c * STRIDE, C[which], d.clusters[c * STRIDE + (which === 'self' ? C.selfError : C.parentError)], eye, k)

/** meshoptimizer's apex cone test: every triangle of c faces away from eye. */
export function coneCulled(d: Dag, c: number, eye: ArrayLike<number>) {
  const f = d.clusters
  const r = c * STRIDE
  const [x, y, z] = [f[r + C.apex] - eye[0], f[r + C.apex + 1] - eye[1], f[r + C.apex + 2] - eye[2]]
  return x * f[r + C.axis] + y * f[r + C.axis + 1] + z * f[r + C.axis + 2] >= f[r + C.cutoff] * Math.hypot(x, y, z)
}

const SECTIONS = ['positions', 'clusters', 'vertices', 'triangles'] as const
type Section = Record<(typeof SECTIONS)[number], { byteOffset: number, byteLength: number }>
export type Entry = Section & { vertexCount: number, clusterCount: number, lod0Count: number, levels: number }

/** meshlets.bin and its per-primitive table (see LAYOUT). */
export function encode(dags: Dag[]) {
  let size = 0
  const entries = dags.map((d) => {
    const e = { vertexCount: d.positions.length / 3, clusterCount: d.clusters.length / STRIDE, lod0Count: d.lod0, levels: d.levels } as Entry
    for (const k of SECTIONS) {
      e[k] = { byteOffset: size, byteLength: d[k].byteLength }
      size += Math.ceil(d[k].byteLength / 4) * 4
    }
    return e
  })
  const bin = new Uint8Array(size)
  dags.forEach((d, i) => SECTIONS.forEach(k => bin.set(new Uint8Array(d[k].buffer, d[k].byteOffset, d[k].byteLength), entries[i][k].byteOffset)))
  return { bin, entries }
}

export function decode(entries: Entry[], bin: ArrayBuffer): Dag[] {
  return entries.map((e) => {
    const view = <T>(A: { new (b: ArrayBuffer, o: number, n: number): T, BYTES_PER_ELEMENT: number }, k: (typeof SECTIONS)[number]) => new A(bin, e[k].byteOffset, e[k].byteLength / A.BYTES_PER_ELEMENT)
    const clusters = view(Float32Array, 'clusters')
    return { positions: view(Float32Array, 'positions'), clusters, ints: new Uint32Array(bin, e.clusters.byteOffset, clusters.length), vertices: view(Uint32Array, 'vertices'), triangles: view(Uint8Array, 'triangles'), lod0: e.lod0Count, levels: e.levels }
  })
}

/** Welded torus knot: the demo mesh (no bake yet) and the test mesh, closed and 2-manifold. */
export function knot(tubular = 768, radial = 96) {
  const g = mergeVertices(new TorusKnotGeometry(1, 0.3, tubular, radial).deleteAttribute('normal').deleteAttribute('uv'))
  return { positions: g.getAttribute('position').array as Float32Array, indices: Uint32Array.from(g.index!.array) }
}
