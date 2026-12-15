import { convertFileSrc } from '@tauri-apps/api/core'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { loadGltf } from '../../../../src/utils/gltfIo'
import { type Pixels, planes } from '../../../../src/utils/pixels'
import { type Live, STRIDE } from './bake'
import { gather, meshStats } from './scene'

export type Stats = ReturnType<typeof meshStats>

/** Each baked texture as an image: coefficients remapped to [0, 1] (SH L1/L2 around 0.5), Axis 6 as is. */
function textures(v: Live): { label: string, title: string, pixels: Pixels }[] {
  const n = v.res * v.res
  const ch = (c: number, scale = 1, bias = 0) => Float32Array.from({ length: n }, (_, i) => Math.min(1, Math.max(0, v.values[i * STRIDE + c] * scale + bias)))
  const signed = (c: number) => ch(c, 1 / 3, 0.5) // |L1|, |L2| of a [0, 1] function stay under ~1.5
  return [
    { label: 'SH L0', title: 'c0 ÷ 2√π: the mean over the sphere', pixels: planes(v.res, v.res, ch(0, 0.282095)) },
    { label: 'SH L1', title: 'c3 c1 c2 (x y z) as RGB, 0.5 = 0', pixels: planes(v.res, v.res, signed(3), signed(1), signed(2)) },
    { label: 'SH L2', title: 'c4 c5 c7 as RGB, 0.5 = 0', pixels: planes(v.res, v.res, signed(4), signed(5), signed(7)) },
    { label: 'Axis +', title: '+x +y +z cone means as RGB', pixels: planes(v.res, v.res, ch(9), ch(10), ch(11)) },
    { label: 'Axis −', title: '−x −y −z cone means as RGB', pixels: planes(v.res, v.res, ch(12), ch(13), ch(14)) },
  ]
}

/**
 * What the Screen draws from: the input mesh (stats, and a GLB URL the viewport can load, `.ply` included)
 * and the baked values, streamed by the running bake or read back from the last report's file.
 */
export function useDirectionalSource() {
  const { input, report, partial, outUrl, run } = useBaker()
  const stats = shallowRef<Stats>()
  const glb = ref('')
  const failed = ref('')
  const revoke = () => glb.value.startsWith('blob:') && URL.revokeObjectURL(glb.value)

  watch(input, async (path, _, onCleanup) => {
    let stale = false
    onCleanup(() => { stale = true })
    stats.value = undefined
    failed.value = ''
    revoke()
    if (!path) return void (glb.value = '')
    const ply = /\.ply$/i.test(path)
    if (!ply) glb.value = convertFileSrc(path) // the viewport loads it directly: never wait on (or fail with) the stats parse
    try {
      const { io, doc } = await loadGltf(path)
      if (stale) return
      const s = gather(doc)
      stats.value = meshStats(s.parts, s.tris)
      if (!ply) return
      const url = URL.createObjectURL(new Blob([await io.writeBinary(doc) as BlobPart]))
      if (stale) return URL.revokeObjectURL(url)
      glb.value = url
    }
    catch (e) {
      if (!stale) failed.value = String(e instanceof Error ? e.message : e)
    }
  }, { immediate: true })
  onBeforeUnmount(revoke)

  const saved = shallowRef<Live>()
  watch(report, async (r) => {
    saved.value = undefined
    const d = r?.data
    if (!d?.values || r?.input !== input.value) return
    const values = new Float32Array(await (await fetch(`${outUrl(d.values)}?r=${run.value}`)).arrayBuffer())
    saved.value = { output: d.output, values, counts: d.counts, res: d.res, uv: d.uv, rays: d.rays, total: d.rays }
  }, { immediate: true })

  const values = computed(() => (partial.value as Live | undefined) ?? saved.value)
  const maps = computed(() => values.value?.output === 'texture' ? textures(values.value) : [])
  return { stats, glb, failed, values, maps }
}
