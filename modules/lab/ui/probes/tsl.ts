// DDGI irradiance volume sampling in three.js TSL (Majercik et al. 2019, RTXGI layout): the twin of `sampleVolume` and of
// probes.wgsl, written to the output as probes.tsl.ts. Layout from probes.json; the three .f32.bin atlases as textures:
// irradiance RGBA and depth RG with linear filtering (half float is enough), probes RGBA read with textureLoad.
import { float, ivec2, max, mix, select, texture, textureLoad, vec2, vec3 } from 'three/tsl'
import type { Texture } from 'three/webgpu'

// shortcut: three's TSL typings reject valid node unions; node glue here is typed loosely
type N = any
export interface DDGILayout { counts: number[], origin: number[], spacing: number[], maxDistance: number, normalBias: number, viewBias: number }
export interface DDGITextures { irradiance: Texture, depth: Texture, probes: Texture }

const IRR = 6
const DEP = 14

function oct(d: N): N {
  const p: N = vec2(d.x, d.z).div(d.x.abs().add(d.y.abs()).add(d.z.abs()))
  const s = vec2(select(p.x.greaterThanEqual(0), 1, -1), select(p.y.greaterThanEqual(0), 1, -1))
  return select(d.y.lessThan(0), vec2(float(1).sub(p.y.abs()), float(1).sub(p.x.abs())).mul(s), p)
}

/** uv of direction `d` in the tile at (col, row) of an atlas with n×n interiors and a 1-texel border. */
function tileUv(l: DDGILayout, n: number, col: N, row: N, d: N): N {
  return vec2(col, row).mul(n + 2).add(1).add(oct(d).mul(0.5).add(0.5).mul(n)).div(vec2(l.counts[0] * l.counts[1] * (n + 2), l.counts[2] * (n + 2)))
}

/** Probe (col, row)'s E/π toward `d` (probe index = col + row · nx·ny, col = x + y · nx). */
export const ddgiProbeIrradiance = (l: DDGILayout, t: DDGITextures, col: N, row: N, d: N): N => texture(t.irradiance, tileUv(l, IRR, col, row, d), 0).rgb

/** E/π at world `p` with normal `n`, `v` toward the viewer; diffuse radiance = albedo × this. `visibility` 0 drops the Chebyshev test. */
export function ddgiIrradiance(l: DDGILayout, t: DDGITextures, p: N, n: N, v: N, visibility: N = float(1)): N {
  const [origin, spacing, last] = [vec3(...l.origin), vec3(...l.spacing), vec3(...l.counts.map(c => c - 1))]
  const pb: N = p.add(n.mul(l.normalBias)).add(v.mul(l.viewBias))
  const base: N = pb.sub(origin).div(spacing).floor().clamp(vec3(0), last)
  const alpha: N = pb.sub(origin.add(base.mul(spacing))).div(spacing).clamp(0, 1)
  let sum: N = vec3(0)
  let total: N = float(0)
  for (let i = 0; i < 8; i++) {
    const o = [i & 1, (i >> 1) & 1, (i >> 2) & 1]
    const c: N = base.add(vec3(...o)).min(last)
    const [col, row] = [c.x.add(c.y.mul(l.counts[0])), c.z]
    const probe: N = textureLoad(t.probes, ivec2(col, row))
    const pp: N = origin.add(c.mul(spacing)).add(probe.xyz)
    const to: N = pp.sub(p)
    let w: N = to.dot(n).div(max(to.length(), 1e-9)).add(1).mul(0.5)
    w = w.mul(w).add(0.2)
    const bp: N = pb.sub(pp)
    const d: N = max(bp.length(), 1e-9)
    const m: N = texture(t.depth, tileUv(l, DEP, col, row, bp.div(d)), 0)
    const dn: N = d.div(l.maxDistance)
    const variance: N = m.x.mul(m.x).sub(m.y).abs()
    const cheb: N = select(dn.greaterThan(m.x), variance.div(variance.add(dn.sub(m.x).mul(dn.sub(m.x)))).pow(3).max(0), 1)
    w = max(1e-6, w.mul(mix(1, max(0.05, cheb), visibility)))
    w = select(w.lessThan(0.2), w.mul(w).mul(w).div(0.04), w)
    const tri = ['x', 'y', 'z'].map((k, j) => (o[j] ? alpha[k] : float(1).sub(alpha[k])))
    w = select(probe.w.lessThan(0.5), 0, w.mul(tri[0]).mul(tri[1]).mul(tri[2]))
    sum = sum.add(ddgiProbeIrradiance(l, t, col, row, n).mul(w))
    total = total.add(w)
  }
  return select(total.greaterThan(0), sum.div(total), vec3(0))
}
