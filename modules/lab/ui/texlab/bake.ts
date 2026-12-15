import { convertFileSrc } from '@tauri-apps/api/core'
import { dispatch, gpu, read, storage } from '../../../../src/utils/gpu'
import { ktx2Levels } from '../../../../src/utils/ktx2'
import { diff, pngBytes, urlPixels } from '../../../../src/utils/pixels'
import type { Pixels } from '../../../../src/utils/pixels'
import type { WebModule } from '../../../../src/utils/webModules'
import { DECODE, decodeCpu, HIDDEN, neuralBytes, train } from './neural'

const fetchBytes = async (path: string) => new Uint8Array(await (await fetch(convertFileSrc(path))).arrayBuffer())

export default {
  info: {
    id: 'texlab',
    inputs: ['png', 'jpg', 'jpeg', 'webp'],
    outputs: ['png', 'bin'],
    options: {
      properties: {
        compare: { type: 'string', default: '', description: 'KTX2 files to compare against, comma-separated, relative to the input (e.g. a ktx2 bake with rdo_sweep: tex.rdo0.ktx2, tex.rdo2.ktx2).' },
        cell: { type: 'integer', minimum: 2, maximum: 16, default: 4, description: 'Texels per latent cell side; 4 with 8 channels is 4 bits per texel, like BC1.' },
        channels: { type: 'integer', minimum: 2, maximum: 16, default: 8, description: 'Latent channels (8 bits each) fed to the MLP.' },
        steps: { type: 'integer', minimum: 100, maximum: 20000, default: 1500, description: 'Adam steps; the last quarter fine-tunes the MLP on the 8-bit latent.' },
        batch: { type: 'integer', minimum: 64, maximum: 16384, default: 2048, description: 'Texels per step.' },
        max_size: { type: 'integer', minimum: 16, maximum: 4096, default: 512, description: 'Longest side the neural codec trains at, when nothing is compared (training is CPU-bound).' },
        min_psnr: { type: 'number', minimum: 20, maximum: 60, default: 40, description: 'The pick is the smallest codec at or above this PSNR.' },
        seed: { type: 'integer', default: 1 },
      },
    },
  },

  async run({ input, options: o, step, log }) {
    const dir = input.replace(/[^\\/]+$/, '')
    const files = (o.compare as string).split(',').map(s => s.trim()).filter(Boolean)
    const decoded = await Promise.all(files.map(async (f) => {
      const path = /^([a-z]:)?[\\/]/i.test(f) ? f : dir + f
      const bytes = await fetchBytes(path)
      const px = (await ktx2Levels(bytes))?.[0]?.[0]
      if (!px) throw new Error(`${f}: not a transcodable KTX2`)
      return { label: f.split(/[\\/]/).pop()!, bytes: bytes.length, px }
    }))
    // compared codecs fix the size; otherwise the source capped to max_size
    let size: { width: number, height: number } | undefined = decoded[0]?.px
    if (!size) {
      const full = await urlPixels(convertFileSrc(input))
      const k = Math.min(1, (o.max_size as number) / Math.max(full.width, full.height))
      size = { width: Math.max(1, Math.round(full.width * k)), height: Math.max(1, Math.round(full.height * k)) }
    }
    const ref = await urlPixels(convertFileSrc(input), size.width, size.height)
    for (const c of decoded) if (c.px.width !== ref.width || c.px.height !== ref.height) throw new Error(`${c.label} is ${c.px.width}×${c.px.height}, the first is ${ref.width}×${ref.height}`)
    await step(0.02)

    const t0 = performance.now()
    const it = train(ref, { cell: o.cell, ch: o.channels, steps: o.steps, batch: o.batch, seed: o.seed })
    let r = it.next()
    for (let last = performance.now(); !r.done; r = it.next()) {
      if (performance.now() - last > 30) {
        await step(0.02 + r.value * 0.9)
        last = performance.now()
      }
    }
    const m = r.value
    log(`trained ${o.steps} steps in ${((performance.now() - t0) / 1000).toFixed(1)} s`)

    // R1: decode on the GPU; V1: the CPU reference must agree within rounding
    const d = await gpu()
    const lat = new Uint8Array(Math.ceil(m.latent.length / 4) * 4)
    lat.set(m.latent)
    const bufs = [storage(d, lat), storage(d, new Float32Array([...m.lo, ...m.hi])), storage(d, m.net), storage(d, m.width * m.height * 4)]
    let neural: Pixels
    try {
      await dispatch(d, DECODE, [m.width, m.height, m.cell, m.ch, m.gw], bufs, m.width, m.height)
      neural = { data: new Uint8ClampedArray(await read(d, bufs[3])), width: m.width, height: m.height }
    }
    finally {
      bufs.forEach(b => b.destroy())
    }
    const cpu = decodeCpu(m).data
    const gap = neural.data.reduce((a, v, i) => Math.max(a, Math.abs(v - cpu[i])), 0)
    if (gap > 1) throw new Error(`GPU decode differs from the CPU reference by ${gap}`)
    await step(0.95)

    const nb = neuralBytes(m)
    const codecs = [{ file: 'neural.png', label: `neural ${m.cell}×${m.cell}·${m.ch}`, bytes: nb, px: neural }, ...decoded.map(c => ({ ...c, file: c.label.replace(/\.ktx2$/i, '.png') }))]
      .map(c => ({ ...c, psnr: diff(ref, c.px).psnr }))
    const ok = codecs.filter(c => c.psnr >= o.min_psnr)
    const pick = (ok.length ? ok.sort((a, b) => a.bytes - b.bytes)[0] : [...codecs].sort((a, b) => b.psnr - a.psnr)[0]).file
    log(codecs.map(c => `${c.label}: ${c.bytes} B, ${c.psnr.toFixed(2)} dB`).join(' · '))

    const blob = new Uint8Array(nb)
    blob.set(m.latent)
    blob.set(new Uint8Array(new Float32Array([...m.lo, ...m.hi, ...m.net]).buffer), m.latent.length)
    const out: Record<string, Uint8Array> = { 'reference.png': await pngBytes(ref), 'neural.bin': blob }
    for (const c of codecs) out[c.file] = await pngBytes(c.px)
    await step(1)
    return {
      data: {
        reference: 'reference.png',
        width: ref.width,
        height: ref.height,
        pick,
        min_psnr: o.min_psnr,
        gpu_cpu_max: gap,
        codecs: codecs.map(({ file, label, bytes, psnr }) => ({ file, label, bytes, bpp: +(bytes * 8 / (ref.width * ref.height)).toFixed(2), psnr: psnr === Infinity ? null : +psnr.toFixed(2) })),
        neural: { bin: 'neural.bin', cell: m.cell, channels: m.ch, hidden: HIDDEN, grid: [m.gw, m.gh], layout: 'u8 latent[gh][gw][ch] · f32 lo[ch] · f32 hi[ch] · f32 W1[16][ch] b1[16] W2[3][16] b2[3]' },
      },
      files: out,
    }
  },
} satisfies WebModule
