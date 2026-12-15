import { onBeforeUnmount, onMounted, ref, type Ref, watch } from 'vue'
import tokens from '../../docs/design-rules/tokens.json'
import { gpu } from '../utils/gpu'

const rgb = (hex: string) => `vec3f(${[1, 3, 5].map(i => (Number.parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4)).join(', ')})`

/** Shared prelude: `u.res` canvas px, `u.tex` texture px, `u.a/b/c` the caller's 12 params; `t`/`s` the texture (linear, repeat); `primary`/`bg` tokens. */
const PRELUDE = /* wgsl */`
const primary = ${rgb(tokens.colors.primary)};
const bg = ${rgb(tokens.colors.background)};
struct U { res: vec2f, tex: vec2f, a: vec4f, b: vec4f, c: vec4f }
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var t: texture_2d<f32>;
@group(0) @binding(2) var s: sampler;
struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var v: V;
  v.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  v.uv = vec2f(p.x, 1.0 - p.y);
  return v;
}
// canvas px -> texture uv, contain-fit and centred, scaled by zoom (1 = fit)
fn fit(px: vec2f, zoom: f32) -> vec2f {
  let k = min(u.res.x / u.tex.x, u.res.y / u.tex.y) * zoom;
  return (px - u.res * 0.5) / (u.tex * k) + 0.5;
}
fn inside(uv: vec2f) -> bool { return all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0)); }
`

export type GpuViewStatus = 'idle' | 'loading' | 'ready' | 'error'

/**
 * A fullscreen fragment shader over one image, drawn only when the image, the params or the size change,
 * so an idle preview costs nothing and an interactive one stays far inside a 120 Hz frame.
 */
export function useGpuView(canvas: Ref<HTMLCanvasElement | undefined>, fragment: string, url: Ref<string | undefined>, params: () => number[]) {
  const status = ref<GpuViewStatus>('idle')
  const error = ref('')
  let d: GPUDevice | undefined
  let ctx: GPUCanvasContext | undefined
  let pipe: GPURenderPipeline | undefined
  let layout: GPUBindGroupLayout | undefined
  let ubuf: GPUBuffer | undefined
  let tex: GPUTexture | undefined
  let group: GPUBindGroup | undefined
  let observer: ResizeObserver | undefined
  let raf = 0
  const data = new Float32Array(16)

  function draw() {
    raf = 0
    const el = canvas.value
    if (!d || !ctx || !pipe || !group || !tex || !el?.clientWidth) return
    data.set([el.width, el.height, tex.width, tex.height, ...params()].slice(0, 16))
    d.queue.writeBuffer(ubuf!, 0, data)
    const e = d.createCommandEncoder()
    const pass = e.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] })
    pass.setPipeline(pipe)
    pass.setBindGroup(0, group)
    pass.draw(3)
    pass.end()
    d.queue.submit([e.finish()])
  }
  const invalidate = () => { raf ||= requestAnimationFrame(draw) }

  async function load(u?: string) {
    if (!u || !d || !pipe) return
    status.value = 'loading'
    try {
      const bmp = await createImageBitmap(await (await fetch(u)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
      if (u !== url.value) return bmp.close()
      tex?.destroy()
      tex = d.createTexture({ size: [bmp.width, bmp.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT })
      d.queue.copyExternalImageToTexture({ source: bmp }, { texture: tex }, [bmp.width, bmp.height])
      bmp.close()
      const sampler = d.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' })
      group = d.createBindGroup({ layout: layout!, entries: [{ binding: 0, resource: { buffer: ubuf! } }, { binding: 1, resource: tex.createView() }, { binding: 2, resource: sampler }] })
      status.value = 'ready'
      invalidate()
    }
    catch (e) {
      status.value = 'error'
      error.value = String(e)
    }
  }

  onMounted(async () => {
    try {
      d = await gpu()
      const el = canvas.value!
      const format = navigator.gpu.getPreferredCanvasFormat()
      ctx = el.getContext('webgpu')!
      ctx.configure({ device: d, format, alphaMode: 'opaque' })
      const module = d.createShaderModule({ code: PRELUDE + fragment })
      // explicit layout: 'auto' drops bindings a shader leaves unused (e.g. the sampler when it only uses textureLoad)
      layout = d.createBindGroupLayout({ entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      ] })
      pipe = d.createRenderPipeline({ layout: d.createPipelineLayout({ bindGroupLayouts: [layout] }), vertex: { module }, fragment: { module, targets: [{ format }] } })
      ubuf = d.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
      observer = new ResizeObserver(() => {
        if (!el.clientWidth || !el.clientHeight) return // hidden tab
        el.width = Math.round(el.clientWidth * devicePixelRatio)
        el.height = Math.round(el.clientHeight * devicePixelRatio)
        invalidate()
      })
      observer.observe(el)
      await load(url.value)
    }
    catch (e) {
      status.value = 'error'
      error.value = String(e)
    }
  })
  watch(url, load)
  watch(params, invalidate)
  onBeforeUnmount(() => {
    cancelAnimationFrame(raf)
    observer?.disconnect()
    tex?.destroy()
    ubuf?.destroy()
  })

  return { status, error, invalidate }
}
