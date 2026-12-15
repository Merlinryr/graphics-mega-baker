/**
 * WGSL closest-hit traversal of the BVH from `bvh.ts` (`bvhHit` is its CPU twin): binding 1 = nodes, 2 = triangles.
 * The including shader declares binding 0 (its uniform) and bindings from 3.
 */
// shortcut: lightbaker/trace.ts still carries its own copy (it was being edited in parallel); switch it to this one
export const BVH_TRACE = /* wgsl */`
@group(0) @binding(1) var<storage, read> nd: array<vec4f>;
@group(0) @binding(2) var<storage, read> tr: array<f32>;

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
// closest hit before tmax: (t, triangle); t = tmax on a miss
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
      st[sp] = first;
      st[sp + 1u] = i + 1u;
      sp += 2u;
    }
  }
  return vec2f(best, f32(tri));
}
`
