import type { Document, Node, Primitive } from '@gltf-transform/core'
import { Matrix3, Matrix4, Vector3 } from 'three'
import { sceneNodes } from '../../../../src/utils/gltfIo'

/** A triangle primitive baked once (its first instance), in its own local space, with its node's world matrix. */
export interface Part { prim: Primitive, name: string, m: Matrix4, pos: Float32Array, nor?: Float32Array, tan?: Float32Array, uv?: Float32Array, uvName?: string, idx: Uint32Array }
export type Space = 'object' | 'tangent'

const arr = (p: Primitive, name: string) => p.getAttribute(name)?.getArray() as Float32Array | undefined

/** Owned parts in scene order (the order GLTFLoader builds meshes in), and world triangles of every instance (9 f32 each). */
export function gather(doc: Document, keep = (_: Node) => true) {
  const parts: Part[] = []
  const tris: number[] = []
  const seen = new Set<Primitive>()
  const v = new Vector3()
  for (const node of sceneNodes(doc)) {
    const mesh = node.getMesh()
    if (!mesh || !keep(node)) continue
    const m = new Matrix4().fromArray(node.getWorldMatrix())
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== 4) continue // triangles only
      const pos = prim.getAttribute('POSITION')!
      const idx = prim.getIndices() ? Uint32Array.from(prim.getIndices()!.getArray()!) : Uint32Array.from({ length: pos.getCount() }, (_, i) => i)
      const p = Float32Array.from(pos.getArray()!)
      for (const i of idx) tris.push(...v.fromArray(p, i * 3).applyMatrix4(m).toArray())
      if (seen.has(prim)) continue // instances share the first one's values
      seen.add(prim)
      const uvName = ['TEXCOORD_1', 'TEXCOORD_0'].find(n => prim.getAttribute(n))
      parts.push({ prim, name: mesh.getName() || node.getName() || `mesh ${parts.length}`, m, pos: p, nor: arr(prim, 'NORMAL'), tan: arr(prim, 'TANGENT'), uv: uvName ? arr(prim, uvName) : undefined, uvName, idx })
    }
  }
  return { parts, tris: new Float32Array(tris) }
}

/** 20 f32 per sample: world position, world normal, 3 columns mapping the stored frame to world directions. */
function item(out: number[], part: Part, space: Space, p: Vector3, n: Vector3, t?: number[]) {
  const lin = new Matrix3().setFromMatrix4(part.m)
  const cols = space === 'tangent'
    ? [new Vector3().fromArray(t!), new Vector3().crossVectors(n, new Vector3().fromArray(t!)).multiplyScalar(t![3]), n.clone()].map(c => c.applyMatrix3(lin))
    : [0, 1, 2].map(k => new Vector3().setFromMatrix3Column(lin, k))
  out.push(...p.applyMatrix4(part.m).toArray(), 0, ...n.applyMatrix3(new Matrix3().getNormalMatrix(part.m)).normalize().toArray(), 0, ...cols.flatMap(c => [...c.toArray(), 0]))
}

export function check(parts: Part[], space: Space, uv: boolean) {
  for (const p of parts) {
    if (!p.nor) throw new Error(`mesh "${p.name}" has no NORMAL.`)
    if (space === 'tangent' && !p.tan) throw new Error(`mesh "${p.name}" has no TANGENT: export tangents, or bake in object space.`)
    if (uv && !p.uv) throw new Error(`mesh "${p.name}" has no UVs, so it cannot be baked to a texture. Use the per-vertex output, or unwrap it.`)
  }
}

/** One sample per vertex of every part, in part order. */
export function vertexItems(parts: Part[], space: Space) {
  const out: number[] = []
  for (const part of parts) {
    for (let i = 0; i < part.pos.length / 3; i++) item(out, part, space, new Vector3().fromArray(part.pos, i * 3), new Vector3().fromArray(part.nor!, i * 3), part.tan && Array.from(part.tan.subarray(i * 4, i * 4 + 4)))
  }
  return out
}

/** Owned triangles flattened for the UV rasteriser: world positions and normals (9 f32), UVs (6 f32), and where each came from. */
export function texelSource(parts: Part[]) {
  const w: number[] = []
  const n: number[] = []
  const uv: number[] = []
  const from: [number, number][] = []
  const v = new Vector3()
  parts.forEach((part, pi) => {
    const nm = new Matrix3().getNormalMatrix(part.m)
    for (let t = 0; t < part.idx.length / 3; t++) {
      for (let k = 0; k < 3; k++) {
        const i = part.idx[t * 3 + k]
        w.push(...v.fromArray(part.pos, i * 3).applyMatrix4(part.m).toArray())
        n.push(...v.fromArray(part.nor!, i * 3).applyMatrix3(nm).normalize().toArray())
        uv.push(part.uv![i * 2], part.uv![i * 2 + 1])
      }
      from.push([pi, t])
    }
  })
  return { tris: new Float32Array(w), normals: new Float32Array(n), uv: new Float32Array(uv), from }
}

/** Texel samples from the rasteriser's hits: barycentrics of each hit in its local triangle give the normal and tangent. */
export function texelItems(parts: Part[], space: Space, src: ReturnType<typeof texelSource>, hits: { items: Float32Array, tri: Int32Array }) {
  const out: number[] = []
  const inv = parts.map(p => p.m.clone().invert())
  for (let k = 0; k < hits.tri.length; k++) {
    const [pi, t] = src.from[hits.tri[k]]
    const part = parts[pi]
    const ids = [0, 1, 2].map(j => part.idx[t * 3 + j])
    const p = new Vector3().fromArray(hits.items, k * 8).applyMatrix4(inv[pi])
    const [a, b, c] = ids.map(i => new Vector3().fromArray(part.pos, i * 3))
    const w = bary(p, a, b, c)
    const lerp = (data: Float32Array, size: number) => Array.from({ length: size }, (_, s) => ids.reduce((sum, i, j) => sum + w[j] * data[i * size + s], 0))
    const tan = part.tan && lerp(part.tan, 4)
    item(out, part, space, p, new Vector3().fromArray(lerp(part.nor!, 3)).normalize(), tan && [...new Vector3().fromArray(tan).normalize().toArray(), Math.sign(tan[3]) || 1])
  }
  return out
}

export function bary(p: Vector3, a: Vector3, b: Vector3, c: Vector3) {
  const v0 = b.clone().sub(a)
  const v1 = c.clone().sub(a)
  const v2 = p.clone().sub(a)
  const [d00, d01, d11, d20, d21] = [v0.dot(v0), v0.dot(v1), v1.dot(v1), v2.dot(v0), v2.dot(v1)]
  const den = d00 * d11 - d01 * d01 || 1
  const v = (d11 * d20 - d01 * d21) / den
  const w = (d00 * d21 - d01 * d20) / den
  return [1 - v - w, v, w]
}

/** What the geometry panel shows: counts, extent, which attributes exist, open edges and flipped faces. */
export function meshStats(parts: Part[], tris: Float32Array) {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  tris.forEach((x, i) => { lo[i % 3] = Math.min(lo[i % 3], x); hi[i % 3] = Math.max(hi[i % 3], x) })
  const size = hi.map((h, k) => h - lo[k])
  let boundary = 0
  let opposing = 0
  for (const p of parts) {
    const edges = new Map<string, number>()
    for (let t = 0; t < p.idx.length / 3; t++) {
      const [a, b, c] = [0, 1, 2].map(k => p.idx[t * 3 + k])
      for (const [x, y] of [[a, b], [b, c], [c, a]]) { const key = x < y ? `${x},${y}` : `${y},${x}`; edges.set(key, (edges.get(key) ?? 0) + 1) }
      if (!p.nor) continue
      const [pa, pb, pc] = [a, b, c].map(i => new Vector3().fromArray(p.pos, i * 3))
      const face = pb.sub(pa).cross(pc.sub(pa))
      const avg = [a, b, c].reduce((s, i) => s.add(new Vector3().fromArray(p.nor!, i * 3)), new Vector3())
      if (face.dot(avg) < 0) opposing++
    }
    for (const n of edges.values()) if (n === 1) boundary++
  }
  const has = (k: 'nor' | 'tan' | 'uv') => parts.every(p => p[k]) ? 'loaded' : parts.some(p => p[k]) ? 'partial' : 'missing'
  const vertices = parts.reduce((s, p) => s + p.pos.length / 3, 0)
  return {
    vertices, triangles: tris.length / 9, bounds: size, radius: Math.hypot(...size) / 2,
    normals: has('nor'), uvs: has('uv'), uv_channel: parts[0]?.uvName ?? '', tangents: has('tan'), boundary_edges: boundary, opposing_faces: opposing,
    memory: tris.length * 4 * 2 + vertices * 80, // triangles + BVH (about as much again) + 80 B per vertex sample
  }
}
