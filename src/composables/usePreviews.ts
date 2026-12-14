import type { Report } from './useModel'
import { onBeforeUnmount, shallowRef, watch } from 'vue'
import { ktx2Thumbnail } from '../utils/ktx2'
import { useModel } from './useModel'

/** Thumbnail URLs per image of the current report, sliced from the model bytes or resolved next to the file. */
export function usePreviews() {
  const { report, bytes, resourceUrl, fetchBytes } = useModel()
  const previews = shallowRef<string[]>([])
  const free = () => previews.value.forEach(u => u.startsWith('blob:') && URL.revokeObjectURL(u))

  watch(report, (r) => {
    free()
    const b = bytes.value
    const list = (r?.textures ?? []) as Report[]
    previews.value = list.map(({ mime, preview: p }) => {
      if (!p || !b || mime === 'image/ktx2') return ''
      if (p.uri) return p.uri.startsWith('data:') ? p.uri : resourceUrl(p.uri)
      return URL.createObjectURL(new Blob([b.slice(p.offset, p.offset + p.length)], { type: mime }))
    })
    // KTX2 can't go in an <img>: transcode in the background and patch each slot.
    list.forEach(async ({ mime, preview: p }, i) => {
      if (!p || !b || mime !== 'image/ktx2') return
      try {
        const data = p.uri ? await fetchBytes(p.uri.startsWith('data:') ? p.uri : resourceUrl(p.uri)) : b.subarray(p.offset, p.offset + p.length)
        const png = await ktx2Thumbnail(data)
        if (!png || report.value !== r) return
        const next = [...previews.value]
        next[i] = URL.createObjectURL(png)
        previews.value = next
      }
      catch {} // no thumbnail; the tile shows the placeholder
    })
  }, { immediate: true })
  onBeforeUnmount(free)
  return previews
}
