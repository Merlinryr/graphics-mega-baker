// Runs in headless Chrome, served by src/headless/runner.ts: the same bake.ts and report code as the app.
import { defaults } from '../utils/schema'
import { webModule, webModules, webOutputs } from '../utils/webModules'

// What @tauri-apps/api reaches for: input files come from the runner, every other command is app-only.
;(window as any).__TAURI_INTERNALS__ = {
  convertFileSrc: (path: string) => `/__headless/file/${encodeURIComponent(path)}`,
  invoke: async (cmd: string) => { throw new Error(`'${cmd}' is not available headless`) },
}

export const list = () => webModules.map(m => m.info)

// Runtime.addBinding from the runner: progress and log lines stream out while the bake runs
const emit = (msg: object) => (globalThis as any).__bake?.(JSON.stringify(msg))
let cancelled = false
export const cancel = () => { cancelled = true }

export async function run(id: string, input: string, given: Record<string, unknown>) {
  const m = webModule(id)
  if (!m) throw new Error(`unknown module '${id}'`)
  const options = { ...defaults(m.info.options), ...given }
  cancelled = false
  const { report, files } = webOutputs(id, input, options, await m.run({
    input,
    options,
    log: text => emit({ log: text }),
    preview: () => {},
    step: async (progress) => {
      emit({ progress })
      await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0) })
      if (cancelled) throw new Error('cancelled')
    },
  }))
  for (const [name, bytes] of Object.entries(files)) {
    const res = await fetch(`/__headless/write/${encodeURIComponent(name)}`, { method: 'POST', body: bytes as BlobPart })
    if (!res.ok) throw new Error(`writing ${name}: ${await res.text()}`)
  }
  return { ...report, files: Object.entries(files).map(([path, b]) => ({ path, bytes: b.byteLength })) }
}
