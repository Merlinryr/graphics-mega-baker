/** Cubic cells over a box: `cells` along its longest side. Cell index = x + dims.x · (y + dims.y · z). */
export interface Grid { min: number[], size: number, dims: number[] }

export function grid(min: number[], max: number[], cells: number): Grid {
  const ext = max.map((v, k) => v - min[k])
  const size = Math.max(...ext) / cells || 1
  return { min, size, dims: ext.map(e => Math.max(1, Math.ceil(e / size - 1e-6))) }
}

export const cellCount = (g: Grid) => g.dims[0] * g.dims[1] * g.dims[2]

/** The cell holding `p`, clamped into the grid. */
export function cellAt(g: Grid, p: number[]) {
  const i = p.map((v, k) => Math.min(g.dims[k] - 1, Math.max(0, Math.floor((v - g.min[k]) / g.size))))
  return i[0] + g.dims[0] * (i[1] + g.dims[1] * i[2])
}

/** World box of a triangle soup (9 f32 per triangle). */
export function bounds(tris: Float32Array) {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < tris.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], tris[i])
    hi[i % 3] = Math.max(hi[i % 3], tris[i])
  }
  return { lo, hi }
}

/**
 * Marks every object whose box touches a cell grown by `margin` cells as visible from it: a camera that close may be
 * inside the object or graze it, which rays from inside the cell can miss. `vis` is cells × objects, one u32 each.
 */
export function markNear(g: Grid, boxes: { lo: number[], hi: number[] }[], margin: number, vis: Uint32Array) {
  const n = boxes.length
  boxes.forEach(({ lo, hi }, o) => {
    const a = lo.map((v, k) => Math.max(0, Math.floor((v - g.min[k]) / g.size - margin)))
    const b = hi.map((v, k) => Math.min(g.dims[k] - 1, Math.floor((v - g.min[k]) / g.size + margin)))
    for (let z = a[2]; z <= b[2]; z++) {
      for (let y = a[1]; y <= b[1]; y++) {
        for (let x = a[0]; x <= b[0]; x++) vis[(x + g.dims[0] * (y + g.dims[1] * z)) * n + o] = 1
      }
    }
  })
}

/** cells × objects flags → one bitset per cell, `words` u32 each (object o = bit o % 32 of word o / 32). */
export function pack(vis: Uint32Array, cells: number, objects: number) {
  const words = Math.ceil(objects / 32)
  const bits = new Uint32Array(cells * words)
  for (let c = 0; c < cells; c++) {
    for (let o = 0; o < objects; o++) if (vis[c * objects + o]) bits[c * words + (o >> 5)] |= 1 << (o & 31)
  }
  return { bits, words }
}

export const visible = (bits: Uint32Array, words: number, cell: number, o: number) => (bits[cell * words + (o >> 5)] >>> (o & 31)) & 1
