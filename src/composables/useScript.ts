import type { Document, WebIO } from '@gltf-transform/core'
import { invoke } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { shallowRef } from 'vue'
import type { Codec } from '../utils/compress'
import { rewriteImports } from '../utils/script'
import { useModel } from './useModel'
import { perTab } from './useTab'

export type ScriptStatus = 'idle' | 'running' | 'error'
export interface LogLine { level: 'info' | 'warn' | 'error', text: string }

const EXAMPLE = `import { dedup, prune, weld } from '@gltf-transform/functions'

// \`document\`, \`io\` and \`logger\` are in scope; the result replaces the model.
await document.transform(dedup(), weld(), prune())
logger.info(\`\${document.getRoot().listMeshes().length} meshes\`)
`

// draco3d's emscripten build only reads from disk under Node; handing it the wasm bytes makes it run in the webview.
async function loadDraco() {
  const [enc, dec, encUrl, decUrl] = await Promise.all([
    // @ts-expect-error untyped emscripten build
    import('draco3d/draco_encoder_nodejs.js'),
    // @ts-expect-error untyped emscripten build
    import('draco3d/draco_decoder_nodejs.js'),
    import('draco3d/draco_encoder.wasm?url'),
    import('draco3d/draco_decoder.wasm?url'),
  ])
  const create = async (m: any, url: string) => (m.default ?? m)({ wasmBinary: await (await fetch(url)).arrayBuffer() })
  const [encoder, decoder] = await Promise.all([create(enc, encUrl.default), create(dec, decUrl.default)])
  return { 'draco3d.encoder': encoder, 'draco3d.decoder': decoder }
}

export const useScript = perTab(() => {
  const model = useModel()
  const code = shallowRef(EXAMPLE)
  const status = shallowRef<ScriptStatus>('idle')
  const log = shallowRef<LogLine[]>([])
  const push = (level: LogLine['level'], text: string) => { log.value = [...log.value, { level, text }] }

  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor

  let engine: Promise<{ io: WebIO, mods: Record<string, unknown>, logger: unknown }> | undefined
  function loadEngine() {
    return engine ??= (async () => {
      const [core, functions, extensions, meshopt, draco] = await Promise.all([
        import('@gltf-transform/core'),
        import('@gltf-transform/functions'),
        import('@gltf-transform/extensions'),
        import('meshoptimizer'),
        loadDraco(),
      ])
      await Promise.all([meshopt.MeshoptDecoder.ready, meshopt.MeshoptEncoder.ready])
      const logger = new class extends core.Logger {
        override debug() {}
        override info(t: string) { push('info', t) }
        override warn(t: string) { push('warn', t) }
        override error(t: string) { push('error', t) }
      }(core.Logger.Verbosity.INFO)
      const io = new core.WebIO()
        .setLogger(logger)
        .registerExtensions(extensions.ALL_EXTENSIONS)
        .registerDependencies({ 'meshopt.decoder': meshopt.MeshoptDecoder, 'meshopt.encoder': meshopt.MeshoptEncoder, ...draco })
      const mods: Record<string, unknown> = { '@gltf-transform/core': core, '@gltf-transform/functions': functions, '@gltf-transform/extensions': extensions, 'meshoptimizer': meshopt }
      return { io, mods, logger }
    })().catch((e) => { engine = undefined; throw e })
  }

  async function read(io: WebIO, b: Uint8Array): Promise<Document> {
    const { resourceUrl, fetchBytes } = model
    if (new TextDecoder().decode(b.subarray(0, 4)) === 'glTF') return io.readBinary(b)
    const json = JSON.parse(new TextDecoder().decode(b))
    const uris = [...json.buffers ?? [], ...json.images ?? []].map(x => x.uri as string).filter(u => u && !u.startsWith('data:'))
    const resources = Object.fromEntries(await Promise.all(uris.map(async u => [u, await fetchBytes(resourceUrl(u))])))
    return io.readJSON({ json, resources })
  }

  async function apply(edit: (document: Document, engine: Awaited<ReturnType<typeof loadEngine>>) => Promise<unknown>, from = model.bytes.value!) {
    status.value = 'running'
    log.value = []
    try {
      const e = await loadEngine()
      const document = await read(e.io, from)
      await edit(document, e)
      await model.replace(await e.io.writeBinary(document))
      push('info', 'Done.')
      status.value = 'idle'
    }
    catch (e) {
      push('error', String(e))
      status.value = 'error'
    }
  }

  const run = () => apply((document, { io, mods, logger }) => {
    const __import = (m: string) => mods[m] ?? (() => { throw new Error(`unknown module '${m}'`) })()
    return new AsyncFunction('__import', 'document', 'io', 'logger', rewriteImports(code.value))(__import, document, io, logger)
  })

  // from the original, so trying other settings never stacks lossy passes
  const compress = (codec: Codec, options: Record<string, unknown>) => apply(async (document, { mods }) => {
    const fn = mods['@gltf-transform/functions'] as typeof import('@gltf-transform/functions')
    const { MeshoptEncoder } = mods.meshoptimizer as typeof import('meshoptimizer')
    await document.transform(fn.dedup(), fn.prune(), codec === 'meshopt' ? fn.meshopt({ encoder: MeshoptEncoder, ...options }) : fn.draco(options))
  }, model.original.value!)

  async function exportGlb() {
    const { path, bytes } = model
    const target = await save({ defaultPath: path.value.replace(/\.(glb|gltf)$/i, '.edited.glb'), filters: [{ name: 'glTF binary', extensions: ['glb'] }] })
    if (!target) return
    try {
      await invoke('write_file', bytes.value, { headers: { path: encodeURIComponent(target) } })
      push('info', `Exported ${target}`)
    }
    catch (e) { push('error', String(e)) }
  }

  return { code, status, log, run, compress, exportGlb }
})
