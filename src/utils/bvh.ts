/**
 * Binary BVH over world-space triangles (9 floats each), flattened depth-first for the GPU.
 * Node = 8 floats: min.xyz, a, max.xyz, b. Inner: a = right child (left is the next node), b = 0.
 * Leaf: a = first triangle, b = triangle count. Triangles are reordered to match; `order[i]` is the input index of triangle i.
 * A generator so the caller can slice the build across frames.
 */
export function* buildBvh(tris: Float32Array, leafSize = 4): Generator<void, { nodes: Float32Array, tris: Float32Array, order: Uint32Array }> {
  const n = tris.length / 9
  const order = Uint32Array.from({ length: n }, (_, i) => i)
  const cen = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) cen[i * 3 + k] = (tris[i * 9 + k] + tris[i * 9 + 3 + k] + tris[i * 9 + 6 + k]) / 3
  }
  const nodes: number[] = []
  // explicit stack: [start, end, node index to patch with the right child, or -1]
  const stack: [number, number, number][] = [[0, n, -1]]
  let made = 0
  while (stack.length) {
    const [s, e, parent] = stack.pop()!
    const id = nodes.length / 8
    if (parent >= 0) nodes[parent * 8 + 3] = id
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    const clo = [Infinity, Infinity, Infinity]
    const chi = [-Infinity, -Infinity, -Infinity]
    for (let i = s; i < e; i++) {
      const t = order[i]
      for (let v = 0; v < 3; v++) {
        for (let k = 0; k < 3; k++) {
          const x = tris[t * 9 + v * 3 + k]
          lo[k] = Math.min(lo[k], x)
          hi[k] = Math.max(hi[k], x)
        }
      }
      for (let k = 0; k < 3; k++) {
        clo[k] = Math.min(clo[k], cen[t * 3 + k])
        chi[k] = Math.max(chi[k], cen[t * 3 + k])
      }
    }
    const axis = [0, 1, 2].reduce((a, k) => (chi[k] - clo[k] > chi[a] - clo[a] ? k : a), 0)
    if (e - s <= leafSize || chi[axis] - clo[axis] <= 0) {
      nodes.push(lo[0], lo[1], lo[2], s, hi[0], hi[1], hi[2], e - s)
    }
    else {
      // median split along the widest centroid axis: O(n log n), robust, no SAH tuning
      const part = Array.from(order.subarray(s, e)).sort((a, b) => cen[a * 3 + axis] - cen[b * 3 + axis])
      order.set(part, s)
      const m = (s + e) >> 1
      nodes.push(lo[0], lo[1], lo[2], 0, hi[0], hi[1], hi[2], 0)
      stack.push([m, e, id], [s, m, -1]) // left popped first, so it is node id + 1
    }
    if (++made % 512 === 0) yield
  }
  const out = new Float32Array(n * 9)
  for (let i = 0; i < n; i++) out.set(tris.subarray(order[i] * 9, order[i] * 9 + 9), i * 9)
  return { nodes: new Float32Array(nodes), tris: out, order }
}

/** Möller–Trumbore; returns t or Infinity. */
export function hitTri(tris: Float32Array, i: number, o: number[], d: number[]) {
  const p = (v: number, k: number) => tris[i * 9 + v * 3 + k]
  const e1 = [0, 1, 2].map(k => p(1, k) - p(0, k))
  const e2 = [0, 1, 2].map(k => p(2, k) - p(0, k))
  const q = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]]
  const det = e1[0] * q[0] + e1[1] * q[1] + e1[2] * q[2]
  if (Math.abs(det) < 1e-12) return Infinity
  const s = [0, 1, 2].map(k => o[k] - p(0, k))
  const u = (s[0] * q[0] + s[1] * q[1] + s[2] * q[2]) / det
  if (u < 0 || u > 1) return Infinity
  const r = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]]
  const v = (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / det
  if (v < 0 || u + v > 1) return Infinity
  const t = (e2[0] * r[0] + e2[1] * r[1] + e2[2] * r[2]) / det
  return t > 0 ? t : Infinity
}

/** Closest hit by brute force: the reference the GPU traversal is checked against. */
export function bruteHit(tris: Float32Array, o: number[], d: number[]) {
  let best = Infinity
  for (let i = 0; i < tris.length / 9; i++) best = Math.min(best, hitTri(tris, i, o, d))
  return best
}

/** Closest hit through the flattened BVH, mirroring the WGSL traversal. */
export function bvhHit(nodes: Float32Array, tris: Float32Array, o: number[], d: number[]) {
  const inv = d.map(x => 1 / x)
  const stack = [0]
  let best = Infinity
  while (stack.length) {
    const i = stack.pop()!
    let t0 = 0
    let t1 = best
    for (let k = 0; k < 3; k++) {
      const a = (nodes[i * 8 + k] - o[k]) * inv[k]
      const b = (nodes[i * 8 + 4 + k] - o[k]) * inv[k]
      t0 = Math.max(t0, Math.min(a, b))
      t1 = Math.min(t1, Math.max(a, b))
    }
    if (t0 > t1) continue
    const count = nodes[i * 8 + 7]
    if (count > 0) {
      for (let j = 0; j < count; j++) best = Math.min(best, hitTri(tris, nodes[i * 8 + 3] + j, o, d))
    }
    else {
      stack.push(nodes[i * 8 + 3], i + 1)
    }
  }
  return best
}

export function finish<T>(g: Generator<unknown, T>) {
  let r = g.next()
  while (!r.done) r = g.next()
  return r.value
}
