import { Matrix3, Vector3 } from 'three'

/**
 * Mean curvature per vertex: the mean over its edges of (nᵢ − nⱼ)·(pᵢ − pⱼ) / |pᵢ − pⱼ|², 1/R on a sphere, convex > 0.
 * Vertices split at UV or normal seams share one value, so the map shows no seam.
 */
export function vertexCurvature(pos: Float32Array, nor: Float32Array, idx: Uint32Array) {
  const n = pos.length / 3
  const key = new Map<string, number>()
  const weld = Uint32Array.from({ length: n }, (_, i) => {
    const k = `${pos[i * 3]},${pos[i * 3 + 1]},${pos[i * 3 + 2]}`
    if (!key.has(k)) key.set(k, i)
    return key.get(k)!
  })
  const sum = new Float64Array(n)
  const cnt = new Uint32Array(n)
  for (let t = 0; t < idx.length; t += 3) {
    for (const [a, b] of [[idx[t], idx[t + 1]], [idx[t + 1], idx[t + 2]], [idx[t + 2], idx[t]]]) {
      let dn = 0
      let dp = 0
      for (let c = 0; c < 3; c++) {
        const d = pos[a * 3 + c] - pos[b * 3 + c]
        dn += (nor[a * 3 + c] - nor[b * 3 + c]) * d
        dp += d * d
      }
      if (!dp) continue
      for (const v of [weld[a], weld[b]]) { sum[v] += dn / dp; cnt[v]++ }
    }
  }
  return Float32Array.from({ length: n }, (_, i) => sum[weld[i]] / Math.max(1, cnt[weld[i]]))
}

const m = new Matrix3()
const bt = new Vector3()
/** A world direction in the low mesh's tangent frame (glTF / MikkTSpace: B = w · N × T), encoded to [0, 1]. */
export function toTangent(d: Vector3, t: Vector3, w: number, n: Vector3) {
  bt.crossVectors(n, t).multiplyScalar(w)
  m.set(t.x, bt.x, n.x, t.y, bt.y, n.y, t.z, bt.z, n.z).invert()
  const v = d.clone().applyMatrix3(m).normalize()
  return [v.x * 0.5 + 0.5, v.y * 0.5 + 0.5, v.z * 0.5 + 0.5]
}

/** A distinct colour per id (golden-ratio hue walk), in [0, 1]. */
export const idColor = (i: number) => [0, 2, 4].map(k => 0.5 + 0.5 * Math.cos(2 * Math.PI * (i * 0.618034 + k / 6)))
