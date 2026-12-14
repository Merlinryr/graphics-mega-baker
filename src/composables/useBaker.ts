import { Channel, invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { computed, ref, shallowRef, watch } from 'vue'
import { defaults, type JsonSchema } from '../utils/schema'

export interface ModuleInfo {
  id: string
  inputs: string[]
  outputs: string[]
  options: JsonSchema
}

export type BakeStatus = 'idle' | 'running' | 'cancelling' | 'done' | 'cancelled' | 'error'

const modules = shallowRef<ModuleInfo[]>([])
const moduleId = ref('')
const options = ref<Record<string, unknown>>({})
const input = ref('')
const out = ref('')
const status = ref<BakeStatus>('idle')
const progress = ref(0)
const report = shallowRef<Record<string, any>>()
const error = ref('')

const module = computed(() => modules.value.find(m => m.id === moduleId.value))
const busy = computed(() => status.value === 'running' || status.value === 'cancelling')
const canBake = computed(() => !!module.value && !!input.value && !!out.value && !busy.value)

watch(module, m => { options.value = m ? defaults(m.options) : {} })

async function load() {
  modules.value = await invoke<ModuleInfo[]>('modules')
  moduleId.value ||= modules.value[0]?.id ?? ''
}

async function pickInput() {
  const exts = module.value?.inputs.filter(e => e !== '*') ?? []
  const path = await open({ filters: exts.length ? [{ name: 'Input', extensions: exts }] : undefined })
  if (path) input.value = path
}

async function pickOut() {
  const path = await open({ directory: true })
  if (path) out.value = path
}

async function bake() {
  const channel = new Channel<number>()
  channel.onmessage = p => { progress.value = p }
  status.value = 'running'
  progress.value = 0
  report.value = undefined
  error.value = ''
  try {
    report.value = await invoke('bake', { module: moduleId.value, input: input.value, options: options.value, out: out.value, progress: channel })
    status.value = 'done'
  }
  catch (e) {
    status.value = e === 'cancelled' ? 'cancelled' : 'error'
    error.value = String(e)
  }
}

async function cancel() {
  status.value = 'cancelling'
  await invoke('cancel')
}

export function useBaker() {
  return { modules, moduleId, module, options, input, out, status, progress, report, error, busy, canBake, load, pickInput, pickOut, bake, cancel }
}
