let device: Promise<GPUDevice> | undefined
const pipelines = new Map<string, GPUComputePipeline>()

/** One device for every web bake and preview: pipelines and memory are shared, no per-tab device. */
export function gpu() {
  return device ??= (async () => {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter) throw new Error('WebGPU is unavailable: web modules have no WebGL fallback.')
    // the adapter's real limits, not the 128 MiB defaults: a 4096² flood buffer is 256 MiB
    const { maxStorageBufferBindingSize, maxBufferSize } = adapter.limits
    const d = await adapter.requestDevice({ requiredLimits: { maxStorageBufferBindingSize, maxBufferSize } })
    void d.lost.then(() => {
      device = undefined
      pipelines.clear()
    })
    return d
  })()
}

/** Storage buffer filled from `data`, or zeroed to `data` bytes. Destroy it when the bake ends. */
export function storage(d: GPUDevice, data: ArrayBufferView | number) {
  const size = typeof data === 'number' ? data : data.byteLength
  const b = d.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST })
  if (typeof data !== 'number') d.queue.writeBuffer(b, 0, data)
  return b
}

/**
 * One compute pass, `@workgroup_size(8, 8)`: binding 0 is a uniform made from `params` (f32s), then `buffers` in order.
 * Throws on any validation or out-of-memory error, so a bake can never report done on bad data.
 * Resolves with the submit→done wall time, which `sliced` uses to size the next slice.
 */
export function dispatch(d: GPUDevice, code: string, params: number[], buffers: GPUBuffer[], x: number, y = 1) {
  return dispatchAll(d, [[code, params, buffers]], x, y)
}

/** Several `dispatch` passes in one submit: one GPU round trip instead of one per pass. */
export async function dispatchAll(d: GPUDevice, passes: [code: string, params: number[], buffers: GPUBuffer[]][], x: number, y = 1) {
  d.pushErrorScope('out-of-memory')
  d.pushErrorScope('validation')
  const e = d.createCommandEncoder()
  const uniforms = passes.map(([code, params, buffers]) => {
    let p = pipelines.get(code)
    if (!p) pipelines.set(code, p = d.createComputePipeline({ layout: 'auto', compute: { module: d.createShaderModule({ code }) } }))
    const u = d.createBuffer({ size: Math.ceil(params.length / 4) * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
    d.queue.writeBuffer(u, 0, new Float32Array(params))
    const pass = e.beginComputePass()
    pass.setPipeline(p)
    pass.setBindGroup(0, d.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [u, ...buffers].map((buffer, binding) => ({ binding, resource: { buffer } })) }))
    pass.dispatchWorkgroups(Math.ceil(x / 8), Math.ceil(y / 8))
    pass.end()
    return u
  })
  const t = performance.now()
  d.queue.submit([e.finish()])
  await d.queue.onSubmittedWorkDone()
  const ms = performance.now() - t
  uniforms.forEach(u => u.destroy())
  const err = (await d.popErrorScope()) ?? (await d.popErrorScope())
  if (err) throw new Error(`GPU: ${err.message}`)
  return ms
}

/**
 * Runs `run(start, count)` over [0, total) in slices resized after each one to ~4 ms of GPU,
 * so a long bake shares every frame with the UI instead of stalling one. Returns total GPU ms.
 */
export async function sliced(total: number, first: number, run: (start: number, count: number) => Promise<number>, progress: (done: number) => Promise<void>) {
  let ms = 0
  for (let start = 0, count = first; start < total;) {
    const n = Math.min(count, total - start)
    const t = await run(start, n)
    ms += t
    start += n
    count = Math.max(1, Math.round(n * Math.min(2, 4 / Math.max(t, 0.25))))
    await progress(start / total)
  }
  return ms
}

/** Copies a storage buffer back to the CPU. */
export async function read(d: GPUDevice, src: GPUBuffer) {
  const staging = d.createBuffer({ size: src.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
  const e = d.createCommandEncoder()
  e.copyBufferToBuffer(src, 0, staging, 0, src.size)
  d.queue.submit([e.finish()])
  await staging.mapAsync(GPUMapMode.READ)
  const out = staging.getMappedRange().slice(0)
  staging.destroy()
  return out
}
