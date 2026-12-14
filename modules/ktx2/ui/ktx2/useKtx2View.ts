import type { Channel, Pixels } from '../../../../src/utils/pixels'
import { convertFileSrc } from '@tauri-apps/api/core'
import { computed, ref, shallowRef, watch } from 'vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { ktx2Levels } from '../../../../src/utils/ktx2'
import { channel, diff, urlPixels } from '../../../../src/utils/pixels'

export type View = 'split' | 'source' | 'output' | 'diff'

/** Source vs. KTX2 output of a single-image bake, per mip level, with an error heatmap and PSNR. */
export function useKtx2View() {
  const { input, report, outUrl } = useBaker()
  const data = computed(() => report.value?.data as Record<string, any> | undefined)
  const view = ref<View>('split')
  const chan = ref<Channel>('rgb')
  const level = ref(0)
  const zoom = ref(0)
  const levels = shallowRef<Pixels[][]>()
  const source = shallowRef<Pixels>()
  const sourceUrl = computed(() => /\.(png|jpe?g)$/i.test(input.value) ? convertFileSrc(input.value) : '')

  watch(data, async (d) => {
    levels.value = undefined
    level.value = 0
    if (d?.mode === 'single') {
      const l = await ktx2Levels(new Uint8Array(await (await fetch(outUrl(d.file))).arrayBuffer()))
      if (data.value === d) levels.value = l
    }
    else if (d?.mode === 'decode') {
      const p = await urlPixels(outUrl(d.file))
      if (data.value === d) levels.value = [[p]]
    }
  }, { immediate: true })

  const output = computed(() => levels.value?.[level.value]?.[0])
  // the source resampled to the level shown, so every mip compares like for like
  watch([sourceUrl, output], async ([url, o]) => {
    source.value = undefined
    if (!url) return
    const p = await urlPixels(url, o?.width, o?.height).catch(() => undefined)
    if (url === sourceUrl.value && o === output.value) source.value = p
  }, { immediate: true })

  const score = computed(() => source.value && output.value ? diff(source.value, output.value) : undefined)
  const pick = (p?: Pixels) => p && channel(p, chan.value)
  const frame = computed(() => {
    const [s, o] = [pick(source.value), pick(output.value)]
    switch (view.value) {
      case 'split': return s && o ? { under: s, over: o } : (s ?? o) && { under: (s ?? o)! }
      case 'source': return s && { under: s }
      case 'output': return o && { under: o }
      case 'diff': return score.value && { under: score.value.image }
    }
    return undefined
  })
  const levelOptions = computed(() => (levels.value ?? []).map(([p], i) => ({ value: i, label: `${i}`, title: `${p.width}×${p.height}` })))

  return { data, view, chan, level, zoom, frame, score, output, levelOptions, hasSource: computed(() => !!sourceUrl.value) }
}
