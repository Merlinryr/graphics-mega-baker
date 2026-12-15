import type { ModuleInfo } from '../composables/useBaker'

export interface WebCtx {
  input: string
  options: Record<string, any>
  /** Reports progress, yields a frame to the UI and throws 'cancelled' when the user cancels. */
  step: (p: number) => Promise<void>
  log: (text: string) => void
  /** Hands a partial result to the module's Screen while the bake runs (progressive preview). */
  preview: (value: unknown) => void
}
export interface WebOut { data: Record<string, unknown>, files: Record<string, Uint8Array> }
/** A bake that runs in the webview on WebGPU; same info shape as a Rust module, so tabs, forms and presets work unchanged. */
export interface WebModule { info: ModuleInfo, run: (ctx: WebCtx) => Promise<WebOut> }

// The CLI/MCP run these through headless Chrome (src/headless/), on the same code.
const found = import.meta.glob<WebModule>('../../modules/*/ui/*/bake.ts', { eager: true, import: 'default' })
export const webModules = Object.values(found)
export const webModule = (id: string) => webModules.find(m => m.info.id === id)

/** The report and every file a bake writes, `<id>.report.json` included: one definition for the UI and the headless runner, so their bytes match. */
export function webOutputs(id: string, input: string, options: Record<string, unknown>, { data, files }: WebOut) {
  const report = { module: id, input, options, outputs: Object.keys(files), data }
  return { report, files: { ...files, [`${id}.report.json`]: new TextEncoder().encode(JSON.stringify(report, null, 2)) } }
}
