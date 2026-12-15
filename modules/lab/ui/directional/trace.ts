import { BVH_TRACE } from '../../../../src/utils/bvhTrace'

/** One thread per (vertex, direction) of a batch: the traced value, so every ray runs in parallel. */
export const VALUES = /* wgsl */`
struct P { first: f32, count: f32, dirs: f32, item0: f32, eps: f32, maxd: f32, mode: f32, pad: f32 }
@group(0) @binding(0) var<uniform> p: P;
${BVH_TRACE}
@group(0) @binding(3) var<storage, read> items: array<vec4f>; // per vertex: pos, world normal, 3 columns frame→world
@group(0) @binding(4) var<storage, read> dirs: array<vec4f>;  // bake directions then test directions, in the frame
@group(0) @binding(5) var<storage, read_write> vals: array<f32>;

// mode 0: visibility, 1: distance-weighted visibility, 2: thickness (from just inside the surface)
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let k = u32(p.first) + g.y * 512u + g.x;
  if (g.x >= 512u || k >= u32(p.first + p.count)) { return; }
  let n = u32(p.dirs);
  let b = (u32(p.item0) + k / n) * 5u;
  let o = items[b].xyz + items[b + 1u].xyz * select(p.eps, -p.eps, p.mode > 1.5);
  let d = normalize(mat3x3f(items[b + 2u].xyz, items[b + 3u].xyz, items[b + 4u].xyz) * dirs[k % n].xyz);
  let t = trace(o, d, p.maxd).x;
  let miss = t >= p.maxd;
  // thickness: a miss from inside is a leak at a hard edge or an open sheet, so it reads thin, not maximal
  vals[k] = select(select(t / p.maxd, select(t / p.maxd, 0.0, miss), p.mode > 1.5), select(0.0, 1.0, miss), p.mode < 0.5);
}
`

/**
 * One thread per vertex of a batch: projects its bake values into SH L2 and Axis 6 (as \`basis.ts\`), then scores
 * axis6, sh1 and sh2 against its test values. Out per vertex, 36 f32: sh[9], axis[6], then (Σ|e|, Σe², max|e|)
 * for axis6−ref, sh1−ref, sh2−ref, axis6−sh1, axis6−sh2, sh1−sh2, 3 pad.
 */
export const REDUCE = /* wgsl */`
struct P { first: f32, count: f32, n: f32, tests: f32, item0: f32, cosc: f32, a: f32, b: f32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> dirs: array<vec4f>;
@group(0) @binding(2) var<storage, read> vals: array<f32>;
@group(0) @binding(3) var<storage, read_write> out: array<f32>;
const PI = 3.14159265;

fn basis(d: vec3f) -> array<f32, 9> {
  return array<f32, 9>(0.282095, 0.488603 * d.y, 0.488603 * d.z, 0.488603 * d.x, 1.092548 * d.x * d.y,
    1.092548 * d.y * d.z, 0.315392 * (3.0 * d.z * d.z - 1.0), 1.092548 * d.x * d.z, 0.546274 * (d.x * d.x - d.y * d.y));
}

@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let j = u32(p.first) + g.y * 512u + g.x;
  if (g.x >= 512u || j >= u32(p.first + p.count)) { return; }
  let n = u32(p.n);
  let row = j * (n + u32(p.tests));
  var sh: array<f32, 9>;
  var ax: array<f32, 6>;
  var cn: array<f32, 6>;
  for (var i = 0u; i < n; i++) {
    let d = dirs[i].xyz;
    let v = vals[row + i];
    let y = basis(d);
    for (var m = 0u; m < 9u; m++) { sh[m] += v * y[m]; }
    for (var a = 0u; a < 3u; a++) {
      if (d[a] >= p.cosc) { ax[a] += v; cn[a] += 1.0; }
      if (-d[a] >= p.cosc) { ax[a + 3u] += v; cn[a + 3u] += 1.0; }
    }
  }
  for (var m = 0u; m < 9u; m++) { sh[m] *= 4.0 * PI / f32(n); }
  for (var a = 0u; a < 6u; a++) { ax[a] /= max(cn[a], 1.0); }

  var err: array<f32, 18>;
  for (var t = 0u; t < u32(p.tests); t++) {
    let d = dirs[n + t].xyz;
    let r = vals[row + n + t];
    let y = basis(d);
    var s1 = 0.0;
    var s2 = 0.0;
    for (var m = 0u; m < 9u; m++) { s2 += sh[m] * y[m]; if (m == 3u) { s1 = s2; } }
    let w = d * d;
    let ea = w.x * select(ax[3], ax[0], d.x >= 0.0) + w.y * select(ax[4], ax[1], d.y >= 0.0) + w.z * select(ax[5], ax[2], d.z >= 0.0);
    let e = array<f32, 6>(ea - r, s1 - r, s2 - r, ea - s1, ea - s2, s1 - s2);
    for (var m = 0u; m < 6u; m++) {
      err[m * 3u] += abs(e[m]);
      err[m * 3u + 1u] += e[m] * e[m];
      err[m * 3u + 2u] = max(err[m * 3u + 2u], abs(e[m]));
    }
  }
  let base = (u32(p.item0) + j) * 36u;
  for (var m = 0u; m < 9u; m++) { out[base + m] = sh[m]; }
  for (var a = 0u; a < 6u; a++) { out[base + 9u + a] = ax[a]; }
  for (var m = 0u; m < 18u; m++) { out[base + 15u + m] = err[m]; }
}
`
