import { dispatch, gpu, read, sliced, storage } from '../../../../src/utils/gpu'
import { planes, pngBytes } from '../../../../src/utils/pixels'
import type { WebModule } from '../../../../src/utils/webModules'

// Accumulates `count` samples from `first` into sums: x = GGX scale, y = GGX bias (Karis split sum), z = Charlie sheen DFG.
// Both lobes use a = roughness² (the common convention; not checked against a reference LUT yet).
// x: NdotV (left → right), y: perceptual roughness (top → bottom).
const DFG = /* wgsl */`
struct P { size: f32, first: f32, count: f32, total: f32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read_write> acc: array<vec4f>;
const PI = 3.14159265;
fn hammersley(i: u32, n: f32) -> vec2f { return vec2f(f32(i) / n, f32(reverseBits(i)) * 2.3283064e-10); }
fn vSmithGGX(nv: f32, nl: f32, a: f32) -> f32 { // height-correlated, includes 1/(4 nl nv)
  let a2 = a * a;
  return 0.5 / (nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2));
}
fn dCharlie(a: f32, nh: f32) -> f32 {
  let inv = 1.0 / a;
  let s2 = max(1.0 - nh * nh, 0.0078125);
  return (2.0 + inv) * pow(s2, inv * 0.5) / (2.0 * PI);
}
fn vNeubelt(nv: f32, nl: f32) -> f32 { return 1.0 / (4.0 * (nl + nv - nl * nv)); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let n = u32(p.size);
  if (g.x >= n || g.y >= n) { return; }
  let nv = (f32(g.x) + 0.5) / p.size;
  let rough = (f32(g.y) + 0.5) / p.size;
  let a = rough * rough;
  let vv = vec3f(sqrt(1.0 - nv * nv), 0.0, nv);
  let i = g.y * n + g.x;
  // continue the running sum: one sample-by-sample chain, so the bytes don't depend on how the bake was sliced
  var sum = acc[i].xyz;
  for (var k = 0u; k < u32(p.count); k++) {
    let xi = hammersley(u32(p.first) + k, p.total);
    // GGX importance sample of the half vector
    let phi = 2.0 * PI * xi.x;
    let ct = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
    let st = sqrt(1.0 - ct * ct);
    let h = vec3f(st * cos(phi), st * sin(phi), ct);
    let l = 2.0 * dot(vv, h) * h - vv;
    let nl = saturate(l.z);
    let nh = saturate(h.z);
    let vh = saturate(dot(vv, h));
    if (nl > 0.0) {
      let gv = vSmithGGX(nv, nl, a) * 4.0 * nl * vh / nh;
      let fc = pow(1.0 - vh, 5.0);
      sum += vec3f((1.0 - fc) * gv, fc * gv, 0.0);
    }
    // sheen: uniform hemisphere sample, estimator 2π D V nl
    let ul = vec3f(sqrt(1.0 - xi.y * xi.y) * cos(phi), sqrt(1.0 - xi.y * xi.y) * sin(phi), xi.y);
    let uh = normalize(ul + vv);
    sum.z += 2.0 * PI * dCharlie(max(a, 0.007), uh.z) * vNeubelt(nv, ul.z) * ul.z;
  }
  acc[i] = vec4f(sum, 0.0);
}`

export default {
  info: {
    id: 'brdf',
    inputs: [],
    outputs: ['png', 'bin'],
    options: {
      properties: {
        size: { description: 'LUT side; 32 is plenty with bilinear filtering, 128 for 8-bit exactness.', type: 'integer', minimum: 16, maximum: 512, default: 128 },
        samples: { description: 'Samples per texel (Hammersley); the PNG stops improving past ~1024.', type: 'integer', minimum: 64, maximum: 8192, default: 1024 },
      },
    },
  },

  async run({ options: o, step, log }) {
    const n = o.size as number
    const total = o.samples as number
    const d = await gpu()
    const acc = storage(d, n * n * 16)
    let slices = 0
    let ms: number
    let sums: Float32Array
    try {
      // first slice ~1M samples, then resized from its measured time
      ms = await sliced(total, Math.max(1, Math.floor(2 ** 20 / (n * n))), (first, count) => (slices++, dispatch(d, DFG, [n, first, count, total], [acc], n, n)), p => step(p * 0.95))
      sums = new Float32Array(await read(d, acc))
    }
    finally {
      acc.destroy()
    }
    const lut = sums.map(v => v / total)
    const ch = (c: number) => Float32Array.from({ length: n * n }, (_, i) => Math.min(1, lut[i * 4 + c]))
    const [scale, bias, sheen] = [ch(0), ch(1), ch(2)]
    // white furnace per roughness: E(μ) = scale + bias at F0 = 1, E_avg = 2∫E μ dμ; 1 − E_avg is what multi-scatter must add back
    const eavg = Array.from({ length: n }, (_, y) => {
      let s = 0
      for (let x = 0; x < n; x++) s += (scale[y * n + x] + bias[y * n + x]) * ((x + 0.5) / n)
      return +(2 * s / n).toFixed(4)
    })
    log(`${slices} dispatches, ${ms.toFixed(1)} ms GPU; energy lost at roughness 1: ${((1 - eavg[n - 1]) * 100).toFixed(1)}%`)
    // RGBA32F, row-major, same layout as the PNG: exact values for runtimes that can upload float textures
    const raw = new Float32Array(n * n * 4)
    for (let i = 0; i < n * n; i++) raw.set([scale[i], bias[i], sheen[i], 1], i * 4)
    await step(1)
    return {
      data: { png: 'brdf.png', bin: 'brdf.rgba32f.bin', size: n, samples: total, gpu_ms: +ms.toFixed(1), layout: 'R GGX scale · G GGX bias · B Charlie sheen · x NdotV · y roughness', eavg },
      files: { 'brdf.png': await pngBytes(planes(n, n, scale, bias, sheen)), 'brdf.rgba32f.bin': new Uint8Array(raw.buffer) },
    }
  },
} satisfies WebModule
