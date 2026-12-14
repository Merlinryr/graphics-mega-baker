import { invoke } from '@tauri-apps/api/core'
import { shallowRef, watch } from 'vue'
import { type OutFile, useBaker } from './useBaker'
import { perTab } from './useTab'

export interface Source { dir: boolean, bytes: number, files: OutFile[] }

/** The input as the Input node shows it: a file's size, or a folder's files. */
export const useSource = perTab(() => {
  const { input } = useBaker()
  const source = shallowRef<Source>()
  const error = shallowRef('')

  watch(input, async (path) => {
    source.value = undefined
    error.value = ''
    if (!path) return
    try {
      const s = await invoke<Source>('probe', { path })
      if (path === input.value) source.value = s
    }
    catch (e) {
      if (path === input.value) error.value = String(e)
    }
  }, { immediate: true })

  return { source, error }
})
