import { shBasis } from '../../../../src/utils/sh'

/**
 * The two encodings of a directional function f(d) on the sphere (visibility or thickness), and the reference
 * for the WGSL in `trace.ts` and the GLSL in `evaluator`. Directions live in the baked frame (object or tangent).
 * SH: 9 coefficients of f itself (not an irradiance convolution), three.js order; L1 is the first 4.
 * Axis 6: mean of f inside a cone around +x +y +z −x −y −z, read back as an ambient cube (weights d²).
 */
export type Encoding = 'axis6' | 'sh1' | 'sh2'

/** Spherical Fibonacci points, near-uniform; `phase` rotates the set so a test set never repeats the bake set. */
export function fibonacci(n: number, phase = 0) {
  const out = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) {
    const z = 1 - (2 * i + 1) / n
    const r = Math.sqrt(1 - z * z)
    const a = i * Math.PI * (3 - Math.sqrt(5)) + phase
    out.set([r * Math.cos(a), r * Math.sin(a), z, 0], i * 4)
  }
  return out
}

/** Projects f sampled on `dirs` (vec4 per direction) into 9 SH coefficients and 6 cone means. */
export function project(dirs: Float32Array, f: (d: number[]) => number, cone: number) {
  const n = dirs.length / 4
  const sh = Array.from({ length: 9 }, () => 0)
  const ax = [0, 0, 0, 0, 0, 0]
  const cn = [0, 0, 0, 0, 0, 0]
  const c = Math.cos(cone * Math.PI / 180)
  for (let i = 0; i < n; i++) {
    const d = Array.from(dirs.subarray(i * 4, i * 4 + 3))
    const v = f(d)
    shBasis(d).forEach((y, k) => { sh[k] += v * y * 4 * Math.PI / n })
    for (let a = 0; a < 3; a++) {
      if (d[a] >= c) { ax[a] += v; cn[a]++ }
      if (-d[a] >= c) { ax[a + 3] += v; cn[a + 3]++ }
    }
  }
  return { sh, axis: ax.map((v, a) => v / Math.max(cn[a], 1)) }
}

export function evaluate(e: Encoding, sh: number[], axis: number[], d: number[]) {
  if (e === 'axis6') return d.reduce((s, x, a) => s + x * x * axis[x >= 0 ? a : a + 3], 0)
  return shBasis(d).slice(0, e === 'sh1' ? 4 : 9).reduce((s, y, k) => s + y * sh[k], 0)
}

export type Lang = 'glsl' | 'wgsl'
export type Output = 'vertex' | 'texture'

const STORAGE: Record<Output, string> = {
  vertex: 'vertex attributes _VIS_SH0 (vec4 c0..c3), _VIS_SH1 (vec4 c4..c7), _VIS_SH2 (float c8), _VIS_AXP (+x +y +z), _VIS_AXN (-x -y -z)',
  texture: 'textures (linear, float): t0 = c0..c3, t1 = c4..c7, t2 = (c8, +x, +y, +z), t3 = (-x, -y, -z, 1), sampled with the UV channel in directional.json',
}

/** Runtime evaluator for the chosen language and storage, matching `evaluate`. `d` is normalized, in the baked frame. */
export function evaluator(lang: Lang, output: Output) {
  const head = `// directional baker: f(d) for a normalized d in the baked frame\n// storage: ${STORAGE[output]}\n`
  if (lang === 'glsl') {
    return `${head}float visSH1(vec4 c0, vec3 d) {
  return 0.282095 * c0.x + 0.488603 * (c0.y * d.y + c0.z * d.z + c0.w * d.x);
}
float visSH2(vec4 c0, vec4 c1, float c8, vec3 d) {
  return visSH1(c0, d) + 1.092548 * (c1.x * d.x * d.y + c1.y * d.y * d.z + c1.w * d.x * d.z)
    + 0.315392 * c1.z * (3.0 * d.z * d.z - 1.0) + 0.546274 * c8 * (d.x * d.x - d.y * d.y);
}
float visAxis6(vec3 pos, vec3 neg, vec3 d) {
  return dot(d * d, mix(neg, pos, step(0.0, d)));
}
${output === 'texture'
  ? `float visTextureSH2(sampler2D t0, sampler2D t1, sampler2D t2, vec2 uv, vec3 d) {
  return visSH2(texture(t0, uv), texture(t1, uv), texture(t2, uv).x, d);
}
float visTextureAxis6(sampler2D t2, sampler2D t3, vec2 uv, vec3 d) {
  return visAxis6(texture(t2, uv).yzw, texture(t3, uv).xyz, d);
}
`
  : ''}`
  }
  return `${head}fn visSH1(c0: vec4f, d: vec3f) -> f32 {
  return 0.282095 * c0.x + 0.488603 * (c0.y * d.y + c0.z * d.z + c0.w * d.x);
}
fn visSH2(c0: vec4f, c1: vec4f, c8: f32, d: vec3f) -> f32 {
  return visSH1(c0, d) + 1.092548 * (c1.x * d.x * d.y + c1.y * d.y * d.z + c1.w * d.x * d.z)
    + 0.315392 * c1.z * (3.0 * d.z * d.z - 1.0) + 0.546274 * c8 * (d.x * d.x - d.y * d.y);
}
fn visAxis6(pos: vec3f, neg: vec3f, d: vec3f) -> f32 {
  return dot(d * d, select(neg, pos, d >= vec3f(0.0)));
}
${output === 'texture'
  ? `fn visTextureSH2(t0: texture_2d<f32>, t1: texture_2d<f32>, t2: texture_2d<f32>, s: sampler, uv: vec2f, d: vec3f) -> f32 {
  return visSH2(textureSample(t0, s, uv), textureSample(t1, s, uv), textureSample(t2, s, uv).x, d);
}
fn visTextureAxis6(t2: texture_2d<f32>, t3: texture_2d<f32>, s: sampler, uv: vec2f, d: vec3f) -> f32 {
  return visAxis6(textureSample(t2, s, uv).yzw, textureSample(t3, s, uv).xyz, d);
}
`
  : ''}`
}
