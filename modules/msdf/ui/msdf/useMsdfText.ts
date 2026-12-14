import type { MsdfFont } from './layout'
import { type Ref, ref, shallowRef, watch, watchEffect } from 'vue'
import { layout } from './layout'

// runtime globals the TS DOM lib does not declare
declare const GPUTextureUsage: Record<'TEXTURE_BINDING' | 'COPY_DST' | 'RENDER_ATTACHMENT', number>
declare const GPUBufferUsage: Record<'UNIFORM' | 'VERTEX' | 'COPY_DST', number>

const SHADER = /* wgsl */ `
struct U { px: f32, range: f32, median: f32, _p: f32, size: vec2f, pad: vec2f }
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var t: texture_2d<f32>;
@group(0) @binding(2) var s: sampler;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32, @location(0) r: vec4f, @location(1) st: vec4f) -> V {
  let c = vec2f(f32(i & 1u), f32(i >> 1u));
  let px = u.pad + mix(r.xy, r.zw, c) * u.px;
  var o: V;
  o.p = vec4f(px / u.size * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
  o.uv = mix(st.xy, st.zw, c);
  return o;
}
@fragment fn fs(v: V) -> @location(0) vec4f {
  let c = textureSample(t, s, v.uv);
  let d = select(c.r, max(min(c.r, c.g), min(max(c.r, c.g), c.b)), u.median > 0.5);
  let a = clamp(u.range * (d - 0.5) + 0.5, 0, 1);
  return vec4f(a, a, a, a);
}`

export type TextStatus = 'empty' | 'loading' | 'ready' | 'error'

/** Renders `text` from a baked atlas (json + png URLs) with WebGPU, `size` CSS px per em. */
export function useMsdfText(canvas: Ref<HTMLCanvasElement | undefined>, jsonUrl: Ref<string | undefined>, pngUrl: Ref<string | undefined>, text: Ref<string>, size: Ref<number>) {
  const status = ref<TextStatus>('empty')
  const error = ref('')
  const font = shallowRef<MsdfFont>()
  const gpu = shallowRef<{ device: GPUDevice, ctx: GPUCanvasContext, pipeline: GPURenderPipeline, uniform: GPUBuffer, bind: GPUBindGroup }>()

  watch([canvas, jsonUrl, pngUrl], async ([c, j, p]) => {
    gpu.value?.device.destroy()
    gpu.value = undefined
    font.value = undefined
    if (!c || !j || !p) return void (status.value = 'empty')
    status.value = 'loading'
    try {
      const adapter = await navigator.gpu?.requestAdapter()
      if (!adapter) throw new Error('WebGPU is not available')
      const device = await adapter.requestDevice()
      const [f, bmp] = await Promise.all([
        fetch(j).then(r => r.json() as Promise<MsdfFont>),
        fetch(p).then(r => r.blob()).then(b => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })),
      ])
      const tex = device.createTexture({ size: [bmp.width, bmp.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT })
      device.queue.copyExternalImageToTexture({ source: bmp }, { texture: tex }, [bmp.width, bmp.height])
      const ctx = c.getContext('webgpu') as GPUCanvasContext
      const format = navigator.gpu.getPreferredCanvasFormat()
      ctx.configure({ device, format, alphaMode: 'premultiplied' })
      const module = device.createShaderModule({ code: SHADER })
      const pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, buffers: [{ arrayStride: 32, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }] }] },
        fragment: { module, targets: [{ format, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] },
        primitive: { topology: 'triangle-strip' },
      })
      const uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
      const bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: uniform } },
        { binding: 1, resource: tex.createView() },
        { binding: 2, resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }) },
      ] })
      if (jsonUrl.value !== j) return
      font.value = f
      gpu.value = { device, ctx, pipeline, uniform, bind }
      status.value = 'ready'
    }
    catch (e) {
      error.value = String(e)
      status.value = 'error'
    }
  }, { immediate: true })

  watchEffect(() => {
    const g = gpu.value
    const f = font.value
    const c = canvas.value
    if (!g || !f || !c) return
    const l = layout(f, text.value)
    const dpr = devicePixelRatio
    const px = size.value * dpr
    const pad = 16 * dpr
    c.width = Math.max(1, Math.ceil(l.width * px + 2 * pad))
    c.height = Math.max(1, Math.ceil(l.height * px + 2 * pad))
    c.style.width = `${c.width / dpr}px`
    c.style.height = `${c.height / dpr}px`
    // screen pixels per distance-field unit; MTSDF uses its MSDF channels
    g.device.queue.writeBuffer(g.uniform, 0, new Float32Array([px, f.atlas.distanceRange * px / f.atlas.size, f.atlas.type === 'msdf' || f.atlas.type === 'mtsdf' ? 1 : 0, 0, c.width, c.height, pad, pad]))
    const instances = g.device.createBuffer({ size: Math.max(32, l.quads.byteLength), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST })
    g.device.queue.writeBuffer(instances, 0, l.quads)
    const enc = g.device.createCommandEncoder()
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: g.ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] })
    pass.setPipeline(g.pipeline)
    pass.setBindGroup(0, g.bind)
    pass.setVertexBuffer(0, instances)
    if (l.count) pass.draw(4, l.count)
    pass.end()
    g.device.queue.submit([enc.finish()])
    instances.destroy()
  })

  return { status, error, font }
}
