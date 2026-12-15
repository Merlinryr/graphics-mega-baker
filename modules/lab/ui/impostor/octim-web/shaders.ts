// Vendored 1:1 from octim-baker web/src/shaders.ts @5382afa (https://github.com/Merlinryr/octim-baker). Keep in sync; don't edit here.
/**
 * Impostor shaders, WGSL (WebGPU) and GLSL ES 3.00 (WebGL2). Both implement the same math, line for line:
 *  - vertex: view direction -> grid point (spec §3.2), 3 frames + weights, camera-facing card cut to the
 *    union of the 3 frames' strips (spec §5) with the roll fix and silhouette circle (spec §6);
 *  - fragment: per-fragment ray, plane projection into each frame, one depth-parallax step, blend.
 *    Mip level from the unshifted cell uv, capped at 3 (spec §4.5).
 * Math follows the kvyverse ImpostorStrips/ImpostorStripsParallax shaders (CC BY 4.0), see docs/research.
 * Flags: 1 = blend 3 frames, 2 = strips, 4 = depth parallax, 8 = debug: fill the whole card (no alpha test).
 * shortcut: atlases are sampled at mip 0 only (no mip chain), fine at impostor distances; add per-cell
 * clamped mips if far views shimmer.
 */

export const FLAG_BLEND = 1;
export const FLAG_STRIPS = 2;
export const FLAG_PARALLAX = 4;
export const FLAG_DEBUG_CARD = 8;

export const wgsl = /* wgsl */ `
struct U {
  viewProj: mat4x4f,
  camPos: vec3f, radius: f32,
  lightDir: vec3f, grid: f32,
  layoutMode: f32, cutoff: f32, flags: f32, pad: f32,
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> strips: array<vec2u>;
@group(0) @binding(2) var<storage, read> sil: array<f32>;
@group(0) @binding(3) var albedoTex: texture_2d<f32>;
@group(0) @binding(4) var ndTex: texture_2d<f32>;
@group(0) @binding(5) var samp: sampler;

fn hasFlag(b: u32) -> bool { return (u32(u.flags) & b) != 0u; }
fn sgn(x: f32) -> f32 { return select(-1.0, 1.0, x >= 0.0); }

fn gridOf(d: vec3f) -> vec2f {
  var a = vec3f(d.x, -d.z, d.y);
  var q: vec2f;
  if (u.layoutMode < 0.5) {
    a.z = max(a.z, 0.0);
    let p = a.xy / max(abs(a.x) + abs(a.y) + a.z, 1e-8);
    q = vec2f(p.x + p.y, p.x - p.y);
  } else {
    var p = a.xy / (abs(a.x) + abs(a.y) + abs(a.z));
    if (a.z < 0.0) { p = vec2f((1.0 - abs(p.y)) * sgn(p.x), (1.0 - abs(p.x)) * sgn(p.y)); }
    q = p;
  }
  return (q * 0.5 + 0.5) * (u.grid - 1.0);
}

fn frameDir(ij: vec2f) -> vec3f {
  let e = ij / (u.grid - 1.0) * 2.0 - 1.0;
  var p: vec2f;
  var z: f32;
  if (u.layoutMode < 0.5) {
    p = vec2f(e.x + e.y, e.x - e.y) * 0.5;
    z = 1.0 - abs(p.x) - abs(p.y);
  } else {
    p = e;
    z = 1.0 - abs(e.x) - abs(e.y);
    if (z < 0.0) { p = vec2f((1.0 - abs(e.y)) * sgn(e.x), (1.0 - abs(e.x)) * sgn(e.y)); }
  }
  return normalize(vec3f(p.x, z, -p.y));
}

fn frameRight(f: vec3f) -> vec3f {
  let c = cross(vec3f(0.0, 1.0, 0.0), f);
  if (length(c) < 1e-6) { return vec3f(1.0, 0.0, 0.0); }
  return normalize(c);
}

fn rowEdges(k: u32, row: i32) -> vec2f {
  let w = strips[k];
  let s = u32(row) * 4u;
  let ql = (w.x >> s) & 15u;
  let qr = (w.y >> s) & 15u;
  if (ql == 15u && qr == 0u) { return vec2f(1.0, 0.0); }
  return vec2f(f32(ql) / 32.0, f32(qr + 17u) / 32.0);
}

fn unite(a: vec2f, b: vec2f) -> vec2f { return vec2f(min(a.x, b.x), max(a.y, b.y)); }

fn rowBounds(ij: vec2f, d: vec3f, rightC: vec3f, row: i32) -> vec2f {
  let rowDist = max(0.0, max(f32(row) / 8.0 - 0.5, 0.5 - f32(row + 1) / 8.0));
  let k = u32(ij.y) * u32(u.grid) + u32(ij.x);
  let rk = frameRight(frameDir(ij));
  let rkC = normalize(rk - d * dot(rk, d) + rightC * 0.0001);
  let c = dot(rkC, rightC);
  let sinRoll = sqrt(max(1.0 - c * c, 0.0));
  var edges = rowEdges(k, row);
  if (sinRoll > 0.01) { edges = unite(edges, unite(rowEdges(k, max(row - 1, 0)), rowEdges(k, min(row + 1, 7)))); }
  var rows = edges;
  if (edges.x <= edges.y) { rows = vec2f(edges.x - sinRoll * 0.5, edges.y + sinRoll * 0.5); }
  if (sinRoll > 0.24) { rows = vec2f(0.0, 1.0); }
  let r = sil[k];
  var circle = vec2f(1.0, 0.0);
  if (r > rowDist) {
    let h = sqrt(r * r - rowDist * rowDist);
    circle = vec2f(0.5 - h, 0.5 + h);
  }
  return vec2f(max(rows.x, circle.x), min(rows.y, circle.y));
}

// boundary b (0..8) between rows b-1 and b: both strips' vertices there get the same x, so the card has no cracks
fn boundaryBounds(ij: vec2f, d: vec3f, rightC: vec3f, b: i32) -> vec2f {
  return unite(rowBounds(ij, d, rightC, max(b - 1, 0)), rowBounds(ij, d, rightC, min(b, 7)));
}

struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) pf: vec3f,
  @location(1) @interpolate(flat) camO: vec3f,
  @location(2) @interpolate(flat) cellA: vec2f,
  @location(3) @interpolate(flat) cellB: vec2f,
  @location(4) @interpolate(flat) cellC: vec2f,
  @location(5) @interpolate(flat) w: vec3f,
}

@vertex fn vs(@location(0) strip: vec2f, @location(1) inst: vec4f) -> VOut {
  let camO = (u.camPos - inst.xyz) / inst.w;
  let d = normalize(camO);
  let g = gridOf(d);
  let n1 = u.grid - 1.0;
  var a: vec2f; var b: vec2f; var c: vec2f; var w: vec3f;
  if (hasFlag(1u)) {
    let base = clamp(floor(g), vec2f(0.0), vec2f(n1 - 1.0));
    let f = clamp(g - base, vec2f(0.0), vec2f(1.0));
    a = base;
    b = base + select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), f.x > f.y);
    c = base + vec2f(1.0);
    w = vec3f(1.0 - max(f.x, f.y), abs(f.x - f.y), min(f.x, f.y));
  } else {
    a = clamp(floor(g + 0.5), vec2f(0.0), vec2f(n1));
    b = a; c = a; w = vec3f(1.0, 0.0, 0.0);
  }
  let rightC = normalize(cross(vec3f(0.0, 1.0, 0.0), d + vec3f(0.0001, 0.0, 0.0)));
  let upC = cross(d, rightC);
  let bnd = i32(strip.y - floor(strip.y * 0.5)); // (side, 2r + top) -> boundary r + top
  let ys = f32(bnd) / 8.0;
  var xs = strip.x;
  if (hasFlag(2u)) {
    let ba = boundaryBounds(a, d, rightC, bnd);
    let bb = boundaryBounds(b, d, rightC, bnd);
    let bc = boundaryBounds(c, d, rightC, bnd);
    let lo = min(ba.x, min(bb.x, bc.x)) - 1.0 / 32.0;
    let hi = max(ba.y, max(bb.y, bc.y)) + 1.0 / 32.0;
    xs = select(clamp(mix(lo, hi, strip.x), 0.0, 1.0), 0.5, lo > hi);
  }
  let p = rightC * ((xs * 2.0 - 1.0) * u.radius) + upC * ((ys * 2.0 - 1.0) * u.radius);
  var o: VOut;
  o.pos = u.viewProj * vec4f(inst.xyz + p * inst.w, 1.0);
  o.pf = p; o.camO = camO; o.cellA = a; o.cellB = b; o.cellC = c; o.w = w;
  return o;
}

fn atlasUV(cell: vec2f, q: vec2f) -> vec2f {
  let c = clamp(q, vec2f(0.002), vec2f(0.998));
  return vec2f((cell.x + c.x) / u.grid, 1.0 - (cell.y + c.y) / u.grid);
}

struct Sample { rgb: vec3f, a: f32, n: vec3f }

fn sampleFrame(cell: vec2f, pf: vec3f, dv: vec3f, weight: f32) -> Sample {
  let f = frameDir(cell);
  let r = frameRight(f);
  let up = cross(f, r);
  let df = max(dot(dv, f), 0.05);
  let pk = pf - dv * (dot(pf, f) / df);
  var q = vec2f(dot(pk, r), dot(pk, up)) / (2.0 * u.radius) + 0.5;
  let lod = clamp(log2(max(length(dpdx(q)), length(dpdy(q))) * f32(textureDimensions(albedoTex).x) / u.grid), 0.0, 3.0);
  if (hasFlag(4u)) {
    let depth = textureSampleLevel(ndTex, samp, atlasUV(cell, q), lod).a;
    q = q + vec2f(dot(dv, r), dot(dv, up)) / df * (0.5 - depth);
  }
  let inside = select(0.0, 1.0, all(q >= vec2f(0.0)) && all(q <= vec2f(1.0)));
  let col = textureSampleLevel(albedoTex, samp, atlasUV(cell, q), lod);
  let nd = textureSampleLevel(ndTex, samp, atlasUV(cell, q), lod);
  return Sample(col.rgb, col.a * inside * weight, nd.rgb * 2.0 - 1.0);
}

@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let dv = normalize(i.camO - i.pf);
  let sa = sampleFrame(i.cellA, i.pf, dv, i.w.x);
  let sb = sampleFrame(i.cellB, i.pf, dv, i.w.y);
  let sc = sampleFrame(i.cellC, i.pf, dv, i.w.z);
  let alpha = sa.a + sb.a + sc.a;
  if (hasFlag(8u)) { return vec4f(select(vec3f(0.9, 0.2, 0.2), vec3f(0.2, 0.9, 0.3), alpha >= u.cutoff), 1.0); }
  if (alpha < u.cutoff) { discard; }
  let rgb = (sa.rgb * sa.a + sb.rgb * sb.a + sc.rgb * sc.a) / alpha;
  let n = normalize(sa.n * sa.a + sb.n * sb.a + sc.n * sc.a + vec3f(0.0, 0.0001, 0.0));
  let lit = rgb * (0.35 + 0.8 * max(dot(n, normalize(u.lightDir)), 0.0));
  return vec4f(pow(lit, vec3f(1.0 / 2.2)), 1.0);
}
`;

/** GLSL versions of gridOf / frameDir / frameRight (shared by both GLSL stages). */
const glslCommon = /* glsl */ `
float sgn(float x) { return x >= 0.0 ? 1.0 : -1.0; }
vec2 gridOf(vec3 d) {
  vec3 a = vec3(d.x, -d.z, d.y);
  vec2 q;
  if (layoutMode < 0.5) {
    a.z = max(a.z, 0.0);
    vec2 p = a.xy / max(abs(a.x) + abs(a.y) + a.z, 1e-8);
    q = vec2(p.x + p.y, p.x - p.y);
  } else {
    vec2 p = a.xy / (abs(a.x) + abs(a.y) + abs(a.z));
    if (a.z < 0.0) p = vec2((1.0 - abs(p.y)) * sgn(p.x), (1.0 - abs(p.x)) * sgn(p.y));
    q = p;
  }
  return (q * 0.5 + 0.5) * (grid - 1.0);
}
vec3 frameDir(vec2 ij) {
  vec2 e = ij / (grid - 1.0) * 2.0 - 1.0;
  vec2 p;
  float z;
  if (layoutMode < 0.5) {
    p = vec2(e.x + e.y, e.x - e.y) * 0.5;
    z = 1.0 - abs(p.x) - abs(p.y);
  } else {
    p = e;
    z = 1.0 - abs(e.x) - abs(e.y);
    if (z < 0.0) p = vec2((1.0 - abs(e.y)) * sgn(e.x), (1.0 - abs(e.x)) * sgn(e.y));
  }
  return normalize(vec3(p.x, z, -p.y));
}
vec3 frameRight(vec3 f) {
  vec3 c = cross(vec3(0.0, 1.0, 0.0), f);
  if (length(c) < 1e-6) return vec3(1.0, 0.0, 0.0);
  return normalize(c);
}
`;

export const glslVertex = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
layout(location = 0) in vec2 strip;
layout(location = 1) in vec4 inst;
uniform mat4 viewProj;
uniform vec3 camPos;
uniform float radius, grid, layoutMode;
uniform int flags;
uniform usampler2D stripTex;  // N*N x 1, RGBA32UI: (L, R, floatBits(silhouette), 0)
out vec3 pf;
flat out vec3 camO;
flat out vec2 cellA, cellB, cellC;
flat out vec3 w;
${glslCommon}
vec2 rowEdges(int k, int row) {
  uvec4 t = texelFetch(stripTex, ivec2(k, 0), 0);
  uint s = uint(row) * 4u;
  uint ql = (t.x >> s) & 15u;
  uint qr = (t.y >> s) & 15u;
  if (ql == 15u && qr == 0u) return vec2(1.0, 0.0);
  return vec2(float(ql) / 32.0, float(qr + 17u) / 32.0);
}
vec2 unite(vec2 a, vec2 b) { return vec2(min(a.x, b.x), max(a.y, b.y)); }
vec2 rowBounds(vec2 ij, vec3 d, vec3 rightC, int row) {
  float rowDist = max(0.0, max(float(row) / 8.0 - 0.5, 0.5 - float(row + 1) / 8.0));
  int k = int(ij.y) * int(grid) + int(ij.x);
  vec3 rk = frameRight(frameDir(ij));
  vec3 rkC = normalize(rk - d * dot(rk, d) + rightC * 0.0001);
  float c = dot(rkC, rightC);
  float sinRoll = sqrt(max(1.0 - c * c, 0.0));
  vec2 edges = rowEdges(k, row);
  if (sinRoll > 0.01) edges = unite(edges, unite(rowEdges(k, max(row - 1, 0)), rowEdges(k, min(row + 1, 7))));
  vec2 rows = edges;
  if (edges.x <= edges.y) rows = vec2(edges.x - sinRoll * 0.5, edges.y + sinRoll * 0.5);
  if (sinRoll > 0.24) rows = vec2(0.0, 1.0);
  float r = uintBitsToFloat(texelFetch(stripTex, ivec2(k, 0), 0).z);
  vec2 circle = vec2(1.0, 0.0);
  if (r > rowDist) {
    float h = sqrt(r * r - rowDist * rowDist);
    circle = vec2(0.5 - h, 0.5 + h);
  }
  return vec2(max(rows.x, circle.x), min(rows.y, circle.y));
}
vec2 boundaryBounds(vec2 ij, vec3 d, vec3 rightC, int b) {
  return unite(rowBounds(ij, d, rightC, max(b - 1, 0)), rowBounds(ij, d, rightC, min(b, 7)));
}
void main() {
  camO = (camPos - inst.xyz) / inst.w;
  vec3 d = normalize(camO);
  vec2 g = gridOf(d);
  float n1 = grid - 1.0;
  if ((flags & 1) != 0) {
    vec2 base = clamp(floor(g), vec2(0.0), vec2(n1 - 1.0));
    vec2 f = clamp(g - base, vec2(0.0), vec2(1.0));
    cellA = base;
    cellB = base + (f.x > f.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
    cellC = base + vec2(1.0);
    w = vec3(1.0 - max(f.x, f.y), abs(f.x - f.y), min(f.x, f.y));
  } else {
    cellA = clamp(floor(g + 0.5), vec2(0.0), vec2(n1));
    cellB = cellA; cellC = cellA; w = vec3(1.0, 0.0, 0.0);
  }
  vec3 rightC = normalize(cross(vec3(0.0, 1.0, 0.0), d + vec3(0.0001, 0.0, 0.0)));
  vec3 upC = cross(d, rightC);
  int bnd = int(strip.y - floor(strip.y * 0.5));
  float ys = float(bnd) / 8.0;
  float xs = strip.x;
  if ((flags & 2) != 0) {
    vec2 ba = boundaryBounds(cellA, d, rightC, bnd);
    vec2 bb = boundaryBounds(cellB, d, rightC, bnd);
    vec2 bc = boundaryBounds(cellC, d, rightC, bnd);
    float lo = min(ba.x, min(bb.x, bc.x)) - 1.0 / 32.0;
    float hi = max(ba.y, max(bb.y, bc.y)) + 1.0 / 32.0;
    xs = lo > hi ? 0.5 : clamp(mix(lo, hi, strip.x), 0.0, 1.0);
  }
  vec3 p = rightC * ((xs * 2.0 - 1.0) * radius) + upC * ((ys * 2.0 - 1.0) * radius);
  pf = p;
  gl_Position = viewProj * vec4(inst.xyz + p * inst.w, 1.0);
}
`;

export const glslFragment = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform float radius, grid, layoutMode, cutoff;
uniform int flags;
uniform vec3 lightDir;
uniform sampler2D albedoTex, ndTex;
in vec3 pf;
flat in vec3 camO;
flat in vec2 cellA, cellB, cellC;
flat in vec3 w;
out vec4 outColor;
${glslCommon}
vec2 atlasUV(vec2 cell, vec2 q) {
  vec2 c = clamp(q, vec2(0.002), vec2(0.998));
  return vec2((cell.x + c.x) / grid, 1.0 - (cell.y + c.y) / grid);
}
void sampleFrame(vec2 cell, vec3 dv, float weight, out vec3 rgb, out float a, out vec3 n) {
  vec3 f = frameDir(cell);
  vec3 r = frameRight(f);
  vec3 up = cross(f, r);
  float df = max(dot(dv, f), 0.05);
  vec3 pk = pf - dv * (dot(pf, f) / df);
  vec2 q = vec2(dot(pk, r), dot(pk, up)) / (2.0 * radius) + 0.5;
  float lod = clamp(log2(max(length(dFdx(q)), length(dFdy(q))) * float(textureSize(albedoTex, 0).x) / grid), 0.0, 3.0);
  if ((flags & 4) != 0) {
    float depth = textureLod(ndTex, atlasUV(cell, q), lod).a;
    q += vec2(dot(dv, r), dot(dv, up)) / df * (0.5 - depth);
  }
  float inside = all(greaterThanEqual(q, vec2(0.0))) && all(lessThanEqual(q, vec2(1.0))) ? 1.0 : 0.0;
  vec4 col = textureLod(albedoTex, atlasUV(cell, q), lod);
  vec4 nd = textureLod(ndTex, atlasUV(cell, q), lod);
  rgb = col.rgb; a = col.a * inside * weight; n = nd.rgb * 2.0 - 1.0;
}
void main() {
  vec3 dv = normalize(camO - pf);
  vec3 ra, rb, rc, na, nb, nc; float aa, ab, ac;
  sampleFrame(cellA, dv, w.x, ra, aa, na);
  sampleFrame(cellB, dv, w.y, rb, ab, nb);
  sampleFrame(cellC, dv, w.z, rc, ac, nc);
  float alpha = aa + ab + ac;
  if ((flags & 8) != 0) { outColor = vec4(alpha >= cutoff ? vec3(0.2, 0.9, 0.3) : vec3(0.9, 0.2, 0.2), 1.0); return; }
  if (alpha < cutoff) discard;
  vec3 rgb = (ra * aa + rb * ab + rc * ac) / alpha;
  vec3 n = normalize(na * aa + nb * ab + nc * ac + vec3(0.0, 0.0001, 0.0));
  vec3 lit = rgb * (0.35 + 0.8 * max(dot(n, normalize(lightDir)), 0.0));
  outColor = vec4(pow(lit, vec3(1.0 / 2.2)), 1.0);
}
`;

export const glsl = { vertex: glslVertex, fragment: glslFragment };
