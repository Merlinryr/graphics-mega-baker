import { Channel, convertFileSrc, invoke } from '@tauri-apps/api/core'
import { downloadDir } from '@tauri-apps/api/path'
import { open } from '@tauri-apps/plugin-dialog'
import { watchDebounced } from '@vueuse/core'
import { computed, ref, shallowRef, watch } from 'vue'
import { defaults, type JsonSchema } from '../utils/schema'
import { perTab, useTabId } from './useTab'
import type { LogLine } from './useScript'

export interface ModuleInfo {
  id: string
  inputs: string[]
  outputs: string[]
  options: JsonSchema
}

/** The glTF Report viewer sits in the module tabs but is not a bake module. */
export const VIEWER = 'gltf-report'

export type BakeStatus = 'idle' | 'running' | 'cancelling' | 'done' | 'cancelled' | 'error'
export interface OutFile { path: string, bytes: number }
export type LogEntry = LogLine & { t: number }

// app-wide: the module list and which tab is open; everything else is per tab
const modules = shallowRef<ModuleInfo[]>([])
const moduleId = ref(VIEWER)
const downloads = ref('')

async function load() {
  modules.value = await invoke<ModuleInfo[]>('modules')
  downloads.value = await downloadDir()
}

export const useModules = () => ({ modules, moduleId, load })

/** What a file name must end with to be accepted ('*' any file, 'folder' a directory). */
const extOf = (path: string) => /\.([^.\\/]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''

export const useBaker = perTab(() => {
  const id = useTabId()
  const module = computed(() => modules.value.find(m => m.id === id))
  const accepts = computed(() => module.value?.inputs ?? ['glb', 'gltf'])
  const options = ref<Record<string, unknown>>({})
  const input = ref('')
  const rejected = ref('')
  const out = ref('')
  const status = ref<BakeStatus>('idle')
  const progress = ref(0)
  const report = shallowRef<Record<string, any>>()
  const error = ref('')
  const presets = ref<string[]>([])
  const live = ref(false)
  const run = ref(0)
  const ms = ref(0)
  const log = shallowRef<LogEntry[]>([])
  let current: Promise<void> = Promise.resolve()

  const busy = computed(() => status.value === 'running' || status.value === 'cancelling')
  const canBake = computed(() => !!module.value && !!input.value && !!out.value && !busy.value)
  const files = computed<OutFile[]>(() => report.value?.files ?? [])

  watch(downloads, (d) => { out.value ||= d }, { immediate: true })
  watch(module, (m) => {
    options.value = m ? defaults(m.options) : {}
    void loadPresets()
  }, { immediate: true })

  function note(level: LogLine['level'], text: string) {
    log.value = [...log.value.slice(-299), { t: Date.now(), level, text }]
  }

  async function loadPresets() {
    presets.value = module.value ? await invoke<string[]>('presets', { module: id }) : []
  }

  async function applyPreset(name: string) {
    const m = module.value
    if (m) options.value = { ...defaults(m.options), ...await invoke<Record<string, unknown>>('load_preset', { module: id, name }) }
  }

  async function savePreset(name: string) {
    if (!module.value) return
    await invoke('save_preset', { module: id, name, options: options.value })
    await loadPresets()
  }

  /** Asset URL of a file the bake wrote into the output folder. */
  const outUrl = (file: string) => convertFileSrc(`${out.value}/${file}`)

  /** Sets the input from a drop or a dialog, refusing what this module cannot read. */
  async function setInput(path: string) {
    const ok = accepts.value.includes('*') || accepts.value.includes(extOf(path))
      || (accepts.value.includes('folder') && await invoke<boolean>('is_dir', { path }))
    rejected.value = busy.value ? 'A bake is running: cancel it first.' : ok ? '' : `${path.split(/[\\/]/).pop()} is not accepted here.`
    if (!rejected.value) input.value = path
  }

  async function pickInput(directory = false) {
    const exts = accepts.value.filter(e => e !== '*' && e !== 'folder')
    const path = await open(directory ? { directory } : { filters: exts.length ? [{ name: 'Input', extensions: exts }] : undefined })
    if (path) await setInput(path)
  }

  async function pickOut() {
    const path = await open({ directory: true })
    if (path) out.value = path
  }

  const bake = () => (current = runBake())

  async function runBake() {
    const channel = new Channel<number>()
    channel.onmessage = (p) => { progress.value = p }
    status.value = 'running'
    progress.value = 0
    report.value = undefined
    error.value = ''
    const t0 = performance.now()
    run.value++
    note('info', `#${run.value} ${id}  ${input.value}  →  ${out.value}`)
    note('info', `options ${JSON.stringify(options.value)}`)
    try {
      report.value = await invoke('bake', { module: id, input: input.value, options: options.value, out: out.value, progress: channel })
      status.value = 'done'
      ms.value = Math.round(performance.now() - t0)
      note('info', `#${run.value} done in ${ms.value} ms · wrote ${files.value.length} file(s)`)
    }
    catch (e) {
      status.value = e === 'cancelled' ? 'cancelled' : 'error'
      error.value = String(e)
      note(status.value === 'cancelled' ? 'warn' : 'error', `#${run.value} ${error.value}`)
    }
  }

  async function cancel() {
    status.value = 'cancelling'
    await invoke('cancel', { module: id })
  }

  // Live: re-bake whenever the graph's inputs change, cancelling a bake in flight (ComfyUI "queue on change")
  watchDebounced([options, input, out, live], async () => {
    if (!live.value || !module.value) return
    if (busy.value) {
      await cancel()
      await current
    }
    if (canBake.value) await bake()
  }, { debounce: 400, deep: true })

  return { id, module, accepts, options, input, rejected, out, status, progress, report, error, busy, canBake, presets, live, run, ms, log, files, outUrl, setInput, pickInput, pickOut, bake, cancel, applyPreset, savePreset, clearLog: () => { log.value = [] } }
})
