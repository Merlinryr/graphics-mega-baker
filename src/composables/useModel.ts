import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { computed, shallowRef, watch } from 'vue'
import { useBaker } from './useBaker'
import { perTab } from './useTab'

export type ModelStatus = 'empty' | 'loading' | 'ready' | 'error'
export type Report = Record<string, any>

export const useModel = perTab(() => {
  const { input } = useBaker()
  const status = shallowRef<ModelStatus>('empty')
  const original = shallowRef<Uint8Array>()
  const bytes = shallowRef<Uint8Array>()
  const report = shallowRef<Report>()
  const error = shallowRef('')
  const url = shallowRef('')

  const dir = computed(() => input.value.replace(/[\\/][^\\/]*$/, ''))
  const edited = computed(() => !!bytes.value && bytes.value !== original.value)
  const resourceUrl = (uri: string) => convertFileSrc(`${dir.value}/${decodeURIComponent(uri)}`)

  async function fetchBytes(src: string) {
    const r = await fetch(src)
    if (!r.ok) throw new Error(`${r.status} ${src}`)
    return new Uint8Array(await r.arrayBuffer())
  }

  function setUrl(next: string) {
    if (url.value.startsWith('blob:')) URL.revokeObjectURL(url.value)
    url.value = next
  }

  /** Shows bytes in the viewport and the inspector; the original file keeps its path so .gltf resources resolve. */
  async function show(b: Uint8Array) {
    const path = input.value
    bytes.value = b
    setUrl(b === original.value ? convertFileSrc(path) : URL.createObjectURL(new Blob([b as BlobPart], { type: 'model/gltf-binary' })))
    try {
      const r = await invoke<Report>('inspect', b, { headers: { dir: encodeURIComponent(dir.value) } })
      if (path !== input.value || bytes.value !== b) return
      report.value = r
      status.value = 'ready'
    }
    catch (e) {
      if (path !== input.value || bytes.value !== b) return
      error.value = String(e)
      status.value = 'error'
    }
  }

  watch(input, async (path) => {
    original.value = bytes.value = report.value = undefined
    setUrl('')
    if (!/\.(glb|gltf)$/i.test(path)) return void (status.value = 'empty')
    status.value = 'loading'
    try {
      const b = await fetchBytes(convertFileSrc(path))
      if (path !== input.value) return
      original.value = b
      await show(b)
    }
    catch (e) {
      if (path !== input.value) return
      error.value = String(e)
      status.value = 'error'
    }
  }, { immediate: true })

  const replace = (b: Uint8Array) => show(b)
  const reset = () => original.value && show(original.value)

  return { path: input, dir, status, original, bytes, report, error, url, edited, resourceUrl, fetchBytes, replace, reset }
})
