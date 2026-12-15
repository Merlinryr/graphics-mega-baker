import { Channel, convertFileSrc, invoke } from '@tauri-apps/api/core'
import { downloadDir } from '@tauri-apps/api/path'
import { open } from '@tauri-apps/plugin-dialog'
import { watchDebounced } from '@vueuse/core'
import { computed, ref, shallowRef, watch } from 'vue'
import { defaults, type JsonSchema } from '../utils/schema'
import { perTab, useTabId } from './useTab'
import type { LogLine } from './useScript'
import { type WebModule, webModule, webModules, webOutputs } from '../utils/webModules'

export interface ModuleInfo {
  id: string
  inputs: string[]
  outputs: string[]
  options: JsonSchema
  /** The Screen is an editor that shows the input itself, so the canvas keeps it in front on a new input. */
  editor?: boolean
  /** Starts with Live on: cheap progressive bakes that should follow every option change. */
  live?: boolean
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
  modules.value = [...await invoke<ModuleInfo[]>('modules'), ...webModules.map(m => m.info)]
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
  const picked = ref('')
  /** Each module exports to its own folder in Downloads unless the user picked one. */
  const out = computed(() => picked.value || (downloads.value && `${downloads.value}/${id}`))
  const status = ref<BakeStatus>('idle')
  const progress = ref(0)
  const report = shallowRef<Record<string, any>>()
  const error = ref('')
  const presets = ref<string[]>([])
  const live = ref(false)
  /** The Screen shows its bundled example; off until asked, and off again once an input is set. */
  const example = ref(false)
  watch(module, m => { example.value = false; if (m?.live) live.value = true }, { immediate: true })
  const run = ref(0)
  const ms = ref(0)
  const log = shallowRef<LogEntry[]>([])
  /** A web bake's latest partial result, for live previews; cleared when a bake starts. */
  const partial = shallowRef<unknown>()
  let current: Promise<void> = Promise.resolve()

  const busy = computed(() => status.value === 'running' || status.value === 'cancelling')
  // generators (no inputs) bake from options alone
  const canBake = computed(() => !!module.value && (!!input.value || !accepts.value.length) && !!out.value && !busy.value)
  const files = computed<OutFile[]>(() => report.value?.files ?? [])

  watch(module, (m) => {
    picked.value = ''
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
    if (!rejected.value) { input.value = path; example.value = false }
  }

  async function pickInput(directory = false) {
    const exts = accepts.value.filter(e => e !== '*' && e !== 'folder')
    const path = await open(directory ? { directory } : { filters: exts.length ? [{ name: 'Input', extensions: exts }] : undefined })
    if (path) await setInput(path)
  }

  async function pickOut() {
    const path = await open({ directory: true })
    if (path) picked.value = path
  }

  const bake = () => (current = runBake())

  async function runBake() {
    const channel = new Channel<number>()
    channel.onmessage = (p) => { progress.value = p }
    status.value = 'running'
    progress.value = 0
    report.value = undefined
    partial.value = undefined
    error.value = ''
    const t0 = performance.now()
    run.value++
    note('info', `#${run.value} ${id}  ${input.value}  →  ${out.value}`)
    note('info', `options ${JSON.stringify(options.value)}`)
    try {
      const web = webModule(id)
      report.value = web ? await runWeb(web) : await invoke('bake', { module: id, input: input.value, options: options.value, out: out.value, progress: channel })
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
    if (!webModule(id)) await invoke('cancel', { module: id })
  }

  // Same report shape and files as a Rust bake; the status is the cancel flag.
  async function runWeb(m: WebModule) {
    const { report: base, files: all } = webOutputs(id, input.value, options.value, await m.run({
      input: input.value,
      options: options.value,
      log: text => note('info', text),
      preview: (v) => { partial.value = v },
      step: async (p) => {
        progress.value = p
        // a MessageChannel task, not setTimeout: WebView2 throttles timers in a hidden window and would stall the bake
        await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0) })
        if (status.value === 'cancelling') throw 'cancelled'
      },
    }))
    for (const [name, bytes] of Object.entries(all))
      await invoke('write_file', bytes, { headers: { path: encodeURIComponent(`${out.value}/${name}`) } })
    return { ...base, files: Object.entries(all).map(([path, b]) => ({ path, bytes: b.byteLength })) }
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

  return { id, module, accepts, options, input, rejected, out, status, progress, report, partial, error, busy, canBake, presets, live, example, run, ms, log, files, outUrl, setInput, pickInput, pickOut, bake, cancel, applyPreset, savePreset, clearLog: () => { log.value = [] } }
})
