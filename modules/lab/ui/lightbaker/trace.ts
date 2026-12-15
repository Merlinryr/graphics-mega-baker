// BVH layout and traversal mirror src/utils/bvh.ts (bvhHit), which the in-app oracle compares against.
const TRACE = /* wgsl */`
struct P {
  first: f32, count: f32, s0: f32, spp: f32,
  sun: vec4f,   // direction to the sun, perpendicular irradiance
  zen: vec4f,   // zenith radiance, sun cone half-angle (rad)
  hor: vec4f,   // horizon radiance, albedo
  gnd: vec4f,   // ground radiance, bounce (0/1)
  sc: vec4f,    // ray epsilon, total samples, seed, -
}
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> nd: array<vec4f>;
@group(0) @binding(2) var<storage, read> tr: array<f32>;
const PI = 3.14159265;
const W = 512u; // items per dispatch row

fn vtx(i: u32) -> vec3f { return vec3f(tr[i * 3u], tr[i * 3u + 1u], tr[i * 3u + 2u]); }
fn hitTri(i: u32, o: vec3f, d: vec3f) -> f32 {
  let p0 = vtx(i * 3u);
  let e1 = vtx(i * 3u + 1u) - p0;
  let e2 = vtx(i * 3u + 2u) - p0;
  let q = cross(d, e2);
  let det = dot(e1, q);
  if (abs(det) < 1e-12) { return 1e30; }
  let s = o - p0;
  let u = dot(s, q) / det;
  if (u < 0.0 || u > 1.0) { return 1e30; }
  let r = cross(s, e1);
  let v = dot(d, r) / det;
  if (v < 0.0 || u + v > 1.0) { return 1e30; }
  let t = dot(e2, r) / det;
  return select(1e30, t, t > 0.0);
}
// closest hit: (t, triangle); t = 1e30 on a miss
fn trace(o: vec3f, d: vec3f, tmax: f32) -> vec2f {
  let inv = 1.0 / select(d, vec3f(1e-9), abs(d) < vec3f(1e-9));
  var st: array<u32, 48>;
  var sp = 1u;
  st[0] = 0u;
  var best = tmax;
  var tri = 0u;
  while (sp > 0u) {
    sp -= 1u;
    let i = st[sp];
    let a = (nd[i * 2u].xyz - o) * inv;
    let b = (nd[i * 2u + 1u].xyz - o) * inv;
    let t0 = max(max(max(min(a.x, b.x), min(a.y, b.y)), min(a.z, b.z)), 0.0);
    let t1 = min(min(min(max(a.x, b.x), max(a.y, b.y)), max(a.z, b.z)), best);
    if (t0 > t1) { continue; }
    let count = u32(nd[i * 2u + 1u].w);
    let first = u32(nd[i * 2u].w);
    if (count > 0u) {
      for (var j = 0u; j < count; j++) {
        let t = hitTri(first + j, o, d);
        if (t < best) { best = t; tri = first + j; }
      }
    } else if (sp < 46u) {
      st[sp] = first; // right child
      st[sp + 1u] = i + 1u; // left child, popped first
      sp += 2u;
    }
  }
  return vec2f(best, f32(tri));
}
`

const SAMPLE = /* wgsl */`
@group(0) @binding(3) var<storage, read> items: array<vec4f>;      // pos, normal (w: 1 hemisphere, 0 sphere)
@group(0) @binding(4) var<storage, read_write> acc: array<vec4f>;  // 9 SH coefficients (rgb) per item; w of the first 3: exact irradiance rgb

fn sky(d: vec3f) -> vec3f { return select(p.gnd.rgb, mix(p.hor.rgb, p.zen.rgb, d.y), d.y >= 0.0); }
fn basis(d: vec3f) -> array<f32, 9> {
  return array<f32, 9>(0.282095, 0.488603 * d.y, 0.488603 * d.z, 0.488603 * d.x, 1.092548 * d.x * d.y,
    1.092548 * d.y * d.z, 0.315392 * (3.0 * d.z * d.z - 1.0), 1.092548 * d.x * d.z, 0.546274 * (d.x * d.x - d.y * d.y));
}
fn frame(n: vec3f) -> mat3x3f {
  let t = normalize(cross(select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.x) > 0.9), n));
  return mat3x3f(t, cross(n, t), n);
}
fn hash(k: u32) -> f32 { var x = k * 747796405u + 2891336453u; x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u; return f32((x >> 22u) ^ x) / 4294967295.0; }
// jittered direction inside the sun's cone, for soft shadows
fn sunRay(xi: vec2f) -> vec3f {
  let c = 1.0 - xi.x * (1.0 - cos(p.zen.w));
  let s = sqrt(max(0.0, 1.0 - c * c));
  return frame(p.sun.xyz) * vec3f(s * cos(2.0 * PI * xi.y), s * sin(2.0 * PI * xi.y), c);
}
fn visible(o: vec3f, d: vec3f) -> f32 { return select(0.0, 1.0, trace(o, d, 1e30).x >= 1e30); }
// shortcut: one diffuse bounce, its sky term is the hemisphere-average sky with no occlusion; upgrade to full path tracing
fn radiance(o: vec3f, d: vec3f, xi: vec2f) -> vec3f {
  let h = trace(o, d, 1e30);
  if (h.x >= 1e30) { return sky(d); }
  if (p.gnd.w < 0.5) { return vec3f(0.0); }
  let b = u32(h.y) * 3u;
  var n = normalize(cross(vtx(b + 1u) - vtx(b), vtx(b + 2u) - vtx(b)));
  n = select(n, -n, dot(n, d) > 0.0);
  let x = o + d * h.x + n * p.sc.x;
  let ls = sunRay(xi);
  let e = p.sun.w * max(dot(n, p.sun.xyz), 0.0) * visible(x, ls) + PI * 0.5 * (p.zen.rgb + p.hor.rgb) * 0.5 * (0.5 + 0.5 * n.y);
  return p.hor.w / PI * e;
}

@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let k = u32(p.first) + g.y * W + g.x;
  if (g.x >= W || k >= u32(p.first + p.count)) { return; }
  let pos = items[k * 2u].xyz;
  let nrm = items[k * 2u + 1u].xyz;
  let hemi = items[k * 2u + 1u].w > 0.5;
  let o = pos + select(vec3f(0.0), nrm * p.sc.x, hemi);
  let f = frame(nrm);
  let rot = vec2f(hash(k * 2u + u32(p.sc.z)), hash(k * 2u + 1u + u32(p.sc.z)));
  var sh: array<vec3f, 9>;
  var e = vec3f(0.0); // exact cosine-weighted irradiance at the normal, to correct L1 ringing
  for (var s = 0u; s < u32(p.spp); s++) {
    let idx = f32(u32(p.s0) + s);
    let xi = fract(vec2f(idx * 0.7548776662, idx * 0.5698402910) + rot); // R2 sequence, rotated per item
    var d: vec3f;
    var w: f32;
    if (hemi) { // uniform hemisphere
      let r = sqrt(max(0.0, 1.0 - xi.x * xi.x));
      d = f * vec3f(r * cos(2.0 * PI * xi.y), r * sin(2.0 * PI * xi.y), xi.x);
      w = 2.0 * PI;
    } else { // uniform sphere
      let z = 1.0 - 2.0 * xi.x;
      let r = sqrt(max(0.0, 1.0 - z * z));
      d = vec3f(r * cos(2.0 * PI * xi.y), r * sin(2.0 * PI * xi.y), z);
      w = 4.0 * PI;
    }
    let L = radiance(o, d, xi.yx) * w;
    e += L * max(dot(d, nrm), 0.0);
    var y = basis(d);
    for (var i = 0u; i < 9u; i++) { sh[i] += L * y[i]; }
    // the sun as a delta of irradiance along its centre, visibility through a jittered ray
    if (!hemi || dot(nrm, p.sun.xyz) > 0.0) {
      let v = p.sun.w * visible(o, sunRay(xi));
      e += vec3f(v * max(dot(nrm, p.sun.xyz), 0.0));
      y = basis(p.sun.xyz);
      for (var i = 0u; i < 9u; i++) { sh[i] += vec3f(v * y[i]); }
    }
  }
  for (var i = 0u; i < 9u; i++) { acc[k * 9u + i] += vec4f(sh[i], select(0.0, e[min(i, 2u)], i < 3u)); }
}
`

/** Accumulates SH sums (divide by the total sample count) for items [first, first + count). */
export const LIGHT = TRACE + SAMPLE

/** Oracle: closest-hit t for given rays (o, d pairs), to compare with the CPU traversal. */
export const RAYS = `${TRACE}
@group(0) @binding(3) var<storage, read> rays: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> hits: array<f32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let k = g.y * W + g.x;
  if (g.x >= W || k >= u32(p.count)) { return; }
  hits[k] = trace(rays[k * 2u].xyz, rays[k * 2u + 1u].xyz, 1e30).x;
}`

/** Live preview: exact irradiance so far (w channels) → Reinhard + gamma RGBA8 per item, for items [0, count). */
export const PREVIEW = /* wgsl */`
struct P { count: f32, inv: f32, a: f32, b: f32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> acc: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> px: array<u32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let k = g.y * 512u + g.x;
  if (g.x >= 512u || k >= u32(p.count)) { return; }
  let e = max(vec3f(acc[k * 9u].w, acc[k * 9u + 1u].w, acc[k * 9u + 2u].w) * p.inv / 3.14159265, vec3f(0.0));
  px[k] = pack4x8unorm(vec4f(pow(e / (1.0 + e), vec3f(1.0 / 2.2)), 1.0));
}`
