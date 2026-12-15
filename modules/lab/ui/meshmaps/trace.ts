import { BVH_TRACE } from '../../../../src/utils/bvhTrace'

const P = /* wgsl */`struct P { first: f32, count: f32, dist: f32, occ: f32, rays: f32, eps: f32, item0: f32, b: f32 }
@group(0) @binding(0) var<uniform> p: P;`

/**
 * One thread per low-poly texel: from the auto cage (the texel pushed out along its smooth normal by `dist`) a ray
 * goes back in; the first high-poly hit within 2·dist is the detail.
 * Out per texel, 2 vec4: (hit point, t or −1 on a miss), (geometric normal facing out, BVH triangle).
 */
export const HIT = /* wgsl */`${P}
${BVH_TRACE}
@group(0) @binding(3) var<storage, read> items: array<vec4f>; // rasteriser items: pos, 0, normal, 1
@group(0) @binding(4) var<storage, read_write> hit: array<vec4f>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let k = u32(p.first) + g.y * 512u + g.x;
  if (g.x >= 512u || k >= u32(p.first + p.count)) { return; }
  let nl = normalize(items[k * 2u + 1u].xyz);
  let o = items[k * 2u].xyz + nl * p.dist;
  let h = trace(o, -nl, 2.0 * p.dist);
  let ti = u32(h.y);
  var ng = normalize(cross(vtx(ti * 3u + 1u) - vtx(ti * 3u), vtx(ti * 3u + 2u) - vtx(ti * 3u)));
  if (dot(ng, nl) < 0.0) { ng = -ng; }
  let miss = h.x >= 2.0 * p.dist;
  hit[k * 2u] = vec4f(o - nl * h.x, select(h.x, -1.0, miss));
  hit[k * 2u + 1u] = vec4f(select(ng, nl, miss), h.y);
}`

/** One thread per (texel of the batch, ray): a cosine-weighted hemisphere ray out (AO, bent normal) and in (thickness). */
export const RAYS = /* wgsl */`${P}
${BVH_TRACE}
@group(0) @binding(3) var<storage, read> hit: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> vals: array<vec4f>; // (open ? direction : 0, thickness)
fn basis(n: vec3f) -> mat3x3f { // Duff et al. 2017
  let s = select(-1.0, 1.0, n.z >= 0.0);
  let a = -1.0 / (s + n.z);
  let b = n.x * n.y * a;
  return mat3x3f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3f(b, s + n.y * n.y * a, -n.y), n);
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let k = u32(p.first) + g.y * 512u + g.x;
  if (g.x >= 512u || k >= u32(p.first + p.count)) { return; }
  let n = u32(p.rays);
  let tx = u32(p.item0) + k / n;
  let i = k % n;
  let q = hit[tx * 2u];
  if (q.w < 0.0) { vals[k] = vec4f(0.0); return; }
  let ng = hit[tx * 2u + 1u].xyz;
  let u = (f32(i) + 0.5) / f32(n);
  let a = f32(i) * 2.39996323 + fract(sin(f32(tx) * 12.9898) * 43758.5453) * 6.2831853; // per-texel spin: noise, not banding
  let d = basis(ng) * vec3f(sqrt(u) * cos(a), sqrt(u) * sin(a), sqrt(1.0 - u));
  let open = trace(q.xyz + ng * p.eps, d, p.occ).x >= p.occ;
  // a miss from inside is a leak at a hard edge or an open sheet, so it reads thin, not maximal
  let t = trace(q.xyz - ng * p.eps, -d, p.occ).x;
  vals[k] = vec4f(select(vec3f(0.0), d, open), select(t / p.occ, 0.0, t >= p.occ));
}`

/** One thread per texel of the batch: (t, triangle, AO, thickness), (bent normal, 0). */
export const REDUCE = /* wgsl */`${P}
@group(0) @binding(1) var<storage, read> hit: array<vec4f>;
@group(0) @binding(2) var<storage, read> vals: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> out: array<vec4f>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let k = u32(p.first) + g.y * 512u + g.x;
  if (g.x >= 512u || k >= u32(p.first + p.count)) { return; }
  let n = u32(p.rays);
  let tx = u32(p.item0) + k;
  let ng = hit[tx * 2u + 1u];
  var open = 0.0;
  var bent = vec3f(0.0);
  var thick = 0.0;
  for (var i = 0u; i < n; i++) {
    let v = vals[k * n + i];
    open += length(v.xyz);
    bent += v.xyz;
    thick += v.w;
  }
  out[tx * 2u] = vec4f(hit[tx * 2u].w, ng.w, select(1.0, open / f32(n), n > 0u), select(0.0, thick / f32(n), n > 0u));
  out[tx * 2u + 1u] = vec4f(select(ng.xyz, normalize(bent), open > 0.0), 0.0);
}`
