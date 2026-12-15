const sub = (a: number[], b: number[]) => a.map((x, i) => x - b[i])
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: number[]) => { const l = Math.hypot(...a) || 1; return a.map(x => x / l) }
const vert = (t: Float32Array, i: number, v: number) => [t[i * 9 + v * 3], t[i * 9 + v * 3 + 1], t[i * 9 + v * 3 + 2]]

/**
 * Lightmap UVs with one chart per triangle, laid flat at its true shape and shelf-packed with `pad` texels of gutter.
 * shortcut: per-triangle charts put seams on every edge (dilation hides most); replace with xatlas charts (M8 R2).
 * Returns 6 floats per triangle in [0, 1].
 */
export function packTriangles(tris: Float32Array, res: number, pad = 2) {
  const n = tris.length / 9
  // each chart is at least (1 + 2·pad)² texels, so past this count packing cannot succeed: fail fast
  const limit = Math.floor((res * res) / (1 + 2 * pad) ** 2 / 2)
  if (n > limit) throw new Error(`per-triangle UV2 fits at most ${limit} triangles at ${res}², this mesh has ${n}. Give it a non-overlapping TEXCOORD_1 (or TEXCOORD_0) from an unwrapper such as xatlas or Blender's Lightmap Pack.`)
  const flat = new Float32Array(n * 6) // a=(0,0), b=(bx,0), c=(cx,cy) in world units
  let area = 0
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2] = [0, 1, 2].map(v => vert(tris, i, v))
    const e1 = sub(p1, p0)
    const e2 = sub(p2, p0)
    const u = norm(e1)
    const w = norm(cross(u, norm(cross(e1, e2))))
    flat.set([0, 0, Math.hypot(...e1), 0, dot(e2, u), Math.abs(dot(e2, w))], i * 6)
    area += Math.hypot(...cross(e1, e2)) / 2
  }
  const box = (i: number, s: number) => {
    const minX = Math.min(0, flat[i * 6 + 4])
    const maxX = Math.max(flat[i * 6 + 2], flat[i * 6 + 4])
    return { minX, w: Math.ceil((maxX - minX) * s) + 2 * pad, h: Math.ceil(flat[i * 6 + 5] * s) + 2 * pad }
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => flat[b * 6 + 5] - flat[a * 6 + 5])
  // texels per world unit: aim for ~35% of the atlas covered by triangles, shrink until everything fits
  for (let s = Math.sqrt((res * res * 0.35) / Math.max(area, 1e-12)); s > 1e-9; s *= 0.85) {
    const uv = new Float32Array(n * 6)
    let x = 0
    let y = 0
    let row = 0
    let fits = true
    for (const i of order) {
      const b = box(i, s)
      if (x + b.w > res) { x = 0; y += row; row = 0 }
      if (y + b.h > res || b.w > res) { fits = false; break }
      for (let v = 0; v < 3; v++) {
        uv[i * 6 + v * 2] = (x + pad + (flat[i * 6 + v * 2] - b.minX) * s) / res
        uv[i * 6 + v * 2 + 1] = (y + pad + flat[i * 6 + v * 2 + 1] * s) / res
      }
      x += b.w
      row = Math.max(row, b.h)
    }
    if (fits) return { uv, texelsPerUnit: s }
  }
  throw new Error('triangles do not fit the lightmap')
}

/**
 * Texel centres covered by each triangle in UV space → world position and normal (8 floats per item: pos, 0, normal, 1).
 * `index` maps a texel to its item or -1; `tri` gives each item's triangle and `attr` its interpolated `attr` input
 * (`k` floats per vertex, 2 by default for UVs). A generator so big lightmaps rasterise across frames.
 */
export function* rasterize(tris: Float32Array, normals: Float32Array, uv: Float32Array, res: number, attr?: Float32Array, k = 2): Generator<void, { index: Int32Array, items: Float32Array, tri: Int32Array, attr: Float32Array, missed: number, conflicts: number }> {
  const index = new Int32Array(res * res).fill(-1)
  const items: number[] = []
  const owner: number[] = []
  const uvs: number[] = []
  let missed = 0 // triangles too small to own a texel centre
  let conflicts = 0 // texel centres claimed by more than one triangle: overlapping UVs
  for (let i = 0; i < tris.length / 9; i++) {
    const before = items.length
    const [ax, ay, bx, by, cx, cy] = Array.from(uv.subarray(i * 6, i * 6 + 6), v => v * res)
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    if (Math.abs(det) < 1e-12) continue
    for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= Math.min(res - 1, Math.ceil(Math.max(ay, by, cy))); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx))); x <= Math.min(res - 1, Math.ceil(Math.max(ax, bx, cx))); x++) {
        const px = x + 0.5
        const py = y + 0.5
        const l0 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det
        const l1 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det
        const l2 = 1 - l0 - l1
        if (l0 < -1e-4 || l1 < -1e-4 || l2 < -1e-4) continue
        if (index[y * res + x] >= 0) {
          if (Math.min(l0, l1, l2) > 1e-4) conflicts++ // centres on a shared edge are not overlap
          continue
        }
        index[y * res + x] = items.length / 8
        const w = [l0, l1, l2]
        const p = [0, 1, 2].map(k => w.reduce((s, wv, v) => s + wv * tris[i * 9 + v * 3 + k], 0))
        const nn = norm([0, 1, 2].map(k => w.reduce((s, wv, v) => s + wv * normals[i * 9 + v * 3 + k], 0)))
        items.push(...p, 0, ...nn, 1)
        owner.push(i)
        if (attr) for (let c = 0; c < k; c++) uvs.push(w.reduce((s, wv, v) => s + wv * attr[(i * 3 + v) * k + c], 0))
      }
    }
    if (items.length === before) missed++
    if (i % 256 === 0) yield
  }
  return { index, items: new Float32Array(items), tri: Int32Array.from(owner), attr: new Float32Array(uvs), missed, conflicts }
}

/** Grows filled texels into empty ones (mean of filled 8-neighbours), `iters` rings, so bilinear taps never read black. */
export function* dilate(data: Float32Array, filled: Uint8Array, res: number, channels: number, iters = 4): Generator<void, void> {
  for (let it = 0; it < iters; it++) {
    const add: [number, number[]][] = []
    for (let y = 0; y < res; y++) {
      for (let x = 0; x < res; x++) {
        if (filled[y * res + x]) continue
        const sum = new Array(channels).fill(0)
        let n = 0
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const X = x + dx
            const Y = y + dy
            if (X < 0 || Y < 0 || X >= res || Y >= res || !filled[Y * res + X]) continue
            for (let c = 0; c < channels; c++) sum[c] += data[(Y * res + X) * channels + c]
            n++
          }
        }
        if (n) add.push([y * res + x, sum.map(v => v / n)])
      }
      yield
    }
    for (const [i, v] of add) {
      data.set(v, i * channels)
      filled[i] = 1
    }
  }
}
