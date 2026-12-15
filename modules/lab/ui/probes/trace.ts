import { BVH_TRACE } from '../../../../src/utils/bvhTrace'

/**
 * DDGI volume sampling in WGSL, the twin of `sampleVolume` in ddgi.ts; written to the output as probes.wgsl.
 * The includer defines the three reads, so the atlases can be storage buffers (the bake) or textures (a runtime).
 */
export const SAMPLE = /* wgsl */`
// DDGI irradiance volume (Majercik et al. 2019, RTXGI layout); see probes.json. Define before including:
//   fn ddgiIrradianceTexel(t: vec2i) -> vec3f  // irradiance atlas texel (E/pi), e.g. textureLoad(irradiance, t, 0).rgb
//   fn ddgiDepthTexel(t: vec2i) -> vec2f       // depth atlas texel (mean, mean^2 of distance / maxDistance)
//   fn ddgiProbe(i: i32) -> vec4f              // probe i: relocation offset xyz, 1 active / 0 inactive
struct DDGIVolume {
  origin: vec4f,  // first probe xyz, max distance
  spacing: vec4f, // probe spacing xyz, normal bias
  counts: vec4f,  // probes per axis xyz, view bias
}
const DDGI_IRR = 6;
const DDGI_DEP = 14;

fn ddgiOct(d: vec3f) -> vec2f {
  let p = d.xz / (abs(d.x) + abs(d.y) + abs(d.z));
  let s = select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0));
  return select(p, (1.0 - abs(p.yx)) * s, d.y < 0.0);
}
// continuous texel coordinate of direction d in probe i's tile, minus half a texel: floor() is the bilinear base
fn ddgiTexel(vol: DDGIVolume, i: i32, n: i32, d: vec3f) -> vec2f {
  let w = i32(vol.counts.x * vol.counts.y);
  return vec2f(f32((i % w) * (n + 2)), f32((i / w) * (n + 2))) + 1.0 + (ddgiOct(d) * 0.5 + 0.5) * f32(n) - 0.5;
}
fn ddgiIrradianceAt(vol: DDGIVolume, i: i32, d: vec3f) -> vec3f {
  let f = ddgiTexel(vol, i, DDGI_IRR, d);
  let b = vec2i(floor(f));
  let t = fract(f);
  return mix(mix(ddgiIrradianceTexel(b), ddgiIrradianceTexel(b + vec2i(1, 0)), t.x), mix(ddgiIrradianceTexel(b + vec2i(0, 1)), ddgiIrradianceTexel(b + vec2i(1, 1)), t.x), t.y);
}
fn ddgiDepthAt(vol: DDGIVolume, i: i32, d: vec3f) -> vec2f {
  let f = ddgiTexel(vol, i, DDGI_DEP, d);
  let b = vec2i(floor(f));
  let t = fract(f);
  return mix(mix(ddgiDepthTexel(b), ddgiDepthTexel(b + vec2i(1, 0)), t.x), mix(ddgiDepthTexel(b + vec2i(0, 1)), ddgiDepthTexel(b + vec2i(1, 1)), t.x), t.y);
}
// E/pi at p with normal n, v pointing toward the viewer; diffuse radiance = albedo * this
fn ddgiIrradiance(vol: DDGIVolume, p: vec3f, n: vec3f, v: vec3f) -> vec3f {
  let counts = vec3i(vol.counts.xyz);
  let pb = p + n * vol.spacing.w + v * vol.counts.w;
  let base = clamp(vec3i(floor((pb - vol.origin.xyz) / vol.spacing.xyz)), vec3i(0), counts - 1);
  let alpha = clamp((pb - (vol.origin.xyz + vec3f(base) * vol.spacing.xyz)) / vol.spacing.xyz, vec3f(0.0), vec3f(1.0));
  var sum = vec3f(0.0);
  var total = 0.0;
  for (var i = 0; i < 8; i++) {
    let o = vec3i(i & 1, (i >> 1u) & 1, (i >> 2u) & 1);
    let c = min(base + o, counts - 1);
    let idx = c.x + counts.x * (c.y + counts.y * c.z);
    let probe = ddgiProbe(idx);
    if (probe.w < 0.5) { continue; }
    let pp = vol.origin.xyz + vec3f(c) * vol.spacing.xyz + probe.xyz;
    let to = pp - p;
    var w = (dot(to, n) / max(length(to), 1e-9) + 1.0) * 0.5;
    w = w * w + 0.2;
    let bp = pb - pp;
    let d = max(length(bp), 1e-9);
    let m = ddgiDepthAt(vol, idx, bp / d);
    let dn = d / vol.origin.w;
    let variance = abs(m.x * m.x - m.y);
    let cheb = select(1.0, max(0.0, pow(variance / (variance + (dn - m.x) * (dn - m.x)), 3.0)), dn > m.x);
    w = max(1e-6, w * max(0.05, cheb));
    if (w < 0.2) { w *= w * w / 0.04; }
    let tri = select(vec3f(1.0) - alpha, alpha, o == vec3i(1));
    w *= tri.x * tri.y * tri.z;
    sum += w * ddgiIrradianceAt(vol, idx, n);
    total += w;
  }
  return select(vec3f(0.0), sum / total, total > 0.0);
}
`

// the bake's reads: atlases and probe data as storage buffers, atlas width from the volume
const READS = (irr: number, dep: number, probes: number) => /* wgsl */`
@group(0) @binding(${probes}) var<storage, read> probeData: array<vec4f>;
@group(0) @binding(${irr}) var<storage, read> irrAtlas: array<vec4f>;
@group(0) @binding(${dep}) var<storage, read> depAtlas: array<vec2f>;
fn ddgiIrradianceTexel(t: vec2i) -> vec3f { return irrAtlas[t.y * i32(p.vol.counts.x * p.vol.counts.y) * (DDGI_IRR + 2) + t.x].rgb; }
fn ddgiDepthTexel(t: vec2i) -> vec2f { return depAtlas[t.y * i32(p.vol.counts.x * p.vol.counts.y) * (DDGI_DEP + 2) + t.x]; }
fn ddgiProbe(i: i32) -> vec4f { return probeData[i]; }
`

/**
 * One thread per (probe, ray): (radiance, distance) as ddgi.ts `blend` reads them. A miss returns the sky; a backface −0.2·t;
 * a frontface albedo × (direct sun / π + the volume's E/π so far), which is how each pass adds a bounce.
 * Probe index `probes` is the sky oracle, at `oracle` and never relocated.
 */
export const RAYS = /* wgsl */`
struct P {
  first: f32, count: f32, rays: f32, probes: f32,
  sun: vec4f,    // direction to the sun, irradiance
  zen: vec4f,    // zenith radiance, ray epsilon
  hor: vec4f,    // horizon radiance, 1 when the atlases hold a previous pass
  gnd: vec4f,    // ground radiance, -
  oracle: vec4f, // sky oracle probe position
  vol: DDGIVolume,
}
@group(0) @binding(0) var<uniform> p: P;
${BVH_TRACE}
${SAMPLE}
${READS(6, 7, 5)}
@group(0) @binding(3) var<storage, read> albedo: array<vec4f>;
@group(0) @binding(4) var<storage, read> dirs: array<vec4f>;
@group(0) @binding(8) var<storage, read_write> rayOut: array<vec4f>;

fn sky(d: vec3f) -> vec3f { return select(p.gnd.rgb, mix(p.hor.rgb, p.zen.rgb, d.y), d.y >= 0.0); }

@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let k = u32(p.first) + g.y * 512u + g.x;
  if (g.x >= 512u || k >= u32(p.first + p.count)) { return; }
  let R = u32(p.rays);
  let i = k / R;
  let c = vec3f(f32(i % u32(p.vol.counts.x)), f32((i / u32(p.vol.counts.x)) % u32(p.vol.counts.y)), f32(i / u32(p.vol.counts.x * p.vol.counts.y)));
  let o = select(p.vol.origin.xyz + c * p.vol.spacing.xyz + probeData[min(i, u32(p.probes) - 1u)].xyz, p.oracle.xyz, i >= u32(p.probes));
  let d = dirs[k % R].xyz;
  let h = trace(o, d, 1e30);
  if (h.x >= 1e30) { rayOut[k] = vec4f(sky(d), 1e27); return; }
  let b = u32(h.y) * 3u;
  let n = normalize(cross(vtx(b + 1u) - vtx(b), vtx(b + 2u) - vtx(b)));
  if (dot(n, d) > 0.0) { rayOut[k] = vec4f(0.0, 0.0, 0.0, -0.2 * h.x); return; }
  let x = o + d * h.x + n * p.zen.w;
  let lit = select(0.0, 1.0, dot(n, p.sun.xyz) > 0.0 && trace(x, p.sun.xyz, 1e30).x >= 1e30);
  var e = vec3f(p.sun.w * max(dot(n, p.sun.xyz), 0.0) * lit / 3.14159265);
  if (p.hor.w > 0.5) { e += ddgiIrradiance(p.vol, x, n, -d); }
  rayOut[k] = vec4f(albedo[u32(h.y)].rgb * e, h.x);
}
`

/** Oracle: the volume sampled on the GPU at given points (pos, normal, toward viewer), to compare with `sampleVolume`. */
export const CHECK = /* wgsl */`
struct P { count: f32, a: f32, b: f32, c: f32, vol: DDGIVolume }
@group(0) @binding(0) var<uniform> p: P;
${SAMPLE}
${READS(2, 3, 1)}
@group(0) @binding(4) var<storage, read> pts: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> res: array<vec4f>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let k = g.y * 512u + g.x;
  if (g.x >= 512u || k >= u32(p.count)) { return; }
  res[k] = vec4f(ddgiIrradiance(p.vol, pts[k * 3u].xyz, pts[k * 3u + 1u].xyz, pts[k * 3u + 2u].xyz), 0.0);
}
`
