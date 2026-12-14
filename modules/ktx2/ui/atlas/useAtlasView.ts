import type { Pixels } from '../../../../src/utils/pixels'
import { computed, ref, shallowRef, watch } from 'vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { ktx2Levels } from '../../../../src/utils/ktx2'

export interface Entry { name: string, page?: number, layer?: number, x?: number, y?: number, w: number, h: number, uv: number[] }

/** Decoded atlas pages (or array layers) of the last bake, with per-page fill rate. */
export function useAtlasView() {
  const { report, outUrl } = useBaker()
  const data = computed(() => report.value?.data as Record<string, any> | undefined)
  const page = ref(0)
  const level = ref(0)
  const hover = ref<Entry>()
  const overlay = ref<'rects' | 'off'>('rects')
  const decoded = shallowRef<Pixels[][][]>([])

  watch(data, async (d) => {
    decoded.value = []
    page.value = level.value = 0
    if (!d?.pages) return
    const all = await Promise.all(d.pages.map(async (p: any) => (await ktx2Levels(new Uint8Array(await (await fetch(outUrl(p.file))).arrayBuffer()))) ?? []))
    if (data.value === d) decoded.value = all
  }, { immediate: true })

  const entries = computed<Entry[]>(() => data.value?.images ?? [])
  const pageEntries = computed(() => entries.value.filter(e => (e.page ?? 0) === page.value))
  const layers = computed(() => decoded.value[page.value]?.[level.value] ?? [])
  const pixels = computed(() => layers.value[0])
  const fill = (p: number) => {
    const pg = data.value?.pages[p]
    const used = entries.value.filter(e => e.page === p).reduce((s, e) => s + e.w * e.h, 0)
    return pg ? used / (pg.width * pg.height) : 0
  }
  const levelOptions = computed(() => (decoded.value[page.value] ?? []).map(([l], i) => ({ value: i, label: `${i}`, title: `${l.width}×${l.height}` })))

  return { data, page, level, hover, overlay, entries, pageEntries, layers, pixels, fill, levelOptions }
}
