// Headless WebGPU host for web modules: Vite serves src/headless/page.ts to headless Chrome over CDP.
// Protocol: one JSON request per stdin line, one reply per stdout line; runs queue, cancel acts at once.
//   {"list":true}                                → {"ok":[info…]}
//   {"run":{"id","input","out","options"}}       → {"progress":0..1}… {"log":"…"}… then {"ok":report} | {"error":"…"}
//   {"cancel":true}                              → the running bake fails with "cancelled" at its next step (no reply);
//                                                  one that ignores it for 10 s (a hang, a lost device) takes the runner down with it
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, createReadStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, isAbsolute } from 'node:path'
import { createInterface } from 'node:readline'
import { createServer, type Plugin } from 'vite'

// startup failures (no Chrome, Vite errors) reach the caller as a reply, not only as stderr
process.on('uncaughtException', (e) => {
  process.stdout.write(`${JSON.stringify({ error: `web module runner: ${e?.message ?? e}` })}\n`)
  process.exit(1)
})
// read stdin from the start: requests can arrive (and stdin end) before Chrome is up
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const root = resolve(import.meta.dirname, '../..')
const job = { input: '', out: '' }

const inside = (dir: string, p: string) => { const r = relative(dir, p); return !!dir && !r.startsWith('..') && !isAbsolute(r) }
const io: Plugin = {
  name: 'headless-io',
  configureServer(s) {
    s.middlewares.use((req, res, next) => {
      const [, kind, arg] = req.url!.match(/^\/__headless\/(file|write|page)\/?([^?]*)/) ?? []
      if (!kind) return next()
      const path = decodeURIComponent(arg)
      if (kind === 'page') return res.end('<!doctype html><meta charset="utf-8">')
      if (kind === 'file') {
        // the input and its siblings (glTF buffers), nothing else
        if (!job.input || !inside(dirname(resolve(job.input)), resolve(path)) || !existsSync(path) || !statSync(path).isFile()) { res.statusCode = 404; return res.end() }
        return createReadStream(path).pipe(res)
      }
      const dest = resolve(job.out, path)
      if (!inside(resolve(job.out), dest)) { res.statusCode = 403; return res.end('outside the output folder') }
      const chunks: Buffer[] = []
      req.on('data', c => chunks.push(c)).on('end', () => {
        try {
          mkdirSync(dirname(dest), { recursive: true })
          writeFileSync(dest, Buffer.concat(chunks))
        }
        catch (e) { res.statusCode = 500; return res.end(String(e)) }
        res.end()
      })
    })
  },
}

function chrome() {
  const env = process.env.BAKER_CHROME
  if (env && !existsSync(env)) throw new Error(`BAKER_CHROME=${env} does not exist`)
  const known = [
    env,
    `${process.env.PROGRAMFILES}/Google/Chrome/Application/chrome.exe`,
    `${process.env['PROGRAMFILES(X86)']}/Microsoft/Edge/Application/msedge.exe`,
    `${process.env.PROGRAMFILES}/Microsoft/Edge/Application/msedge.exe`,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ]
  const found = known.find(p => p && existsSync(p))
  if (!found) throw new Error('no Chrome or Edge found: set BAKER_CHROME to a Chromium executable')
  return found
}

const stdinEnd = process.stdin.listeners('end')
const vite = await createServer({
  configFile: join(root, 'config/vite.config.ts'),
  logLevel: 'error',
  plugins: [io],
  // port 0: never collide with `tauri dev` on 1420; no watcher, so writes into the repo never reload the page
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
})
await vite.listen()
// Vite exits the process when stdin ends; here stdin is the request stream, and its end means: finish and clean up
for (const l of process.stdin.listeners('end')) if (!stdinEnd.includes(l)) process.stdin.off('end', l as () => void)
const origin = vite.resolvedUrls!.local[0].replace(/\/$/, '')

const exe = chrome()
const profile = mkdtempSync(join(tmpdir(), 'baker-chrome-'))
const browser = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' })
let closing = false
async function close() {
  closing = true
  const exited = new Promise(r => browser.once('exit', r))
  browser.kill()
  await Promise.all([exited, vite.close()])
  rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) // helper processes let go of the profile a moment later
}

const portFile = join(profile, 'DevToolsActivePort')
for (let t = 0; !existsSync(portFile) || !readFileSync(portFile, 'utf8').includes('\n'); t++) {
  if (t > 300) throw new Error('Chrome did not start')
  await new Promise(r => setTimeout(r, 50))
}
const port = readFileSync(portFile, 'utf8').split('\n')[0]
const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t: any) => t.type === 'page')
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
// Chrome gone mid-session: pending CDP calls would never settle, so exit and let the caller see EOF
ws.onclose = () => { if (!closing) { process.stderr.write('Chrome exited\n'); rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); process.exit(1) } }

let seq = 0
const pending = new Map<number, (m: any) => void>()
ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data))
  if (m.id) pending.get(m.id)?.(m)
  else if (m.method === 'Runtime.bindingCalled') process.stdout.write(`${m.params.payload}\n`)
  else if (m.method === 'Runtime.consoleAPICalled') process.stderr.write(`${m.params.args.map((a: any) => a.value ?? a.description).join(' ')}\n`)
}
const cdp = (method: string, params = {}) => new Promise<any>((r, j) => {
  pending.set(++seq, m => m.error ? j(new Error(m.error.message)) : r(m.result))
  ws.send(JSON.stringify({ id: seq, method, params }))
})
const call = async (expr: string) => {
  const r = await cdp('Runtime.evaluate', { expression: `(async () => { const p = await import('/src/headless/page.ts'); return ${expr} })()`, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) {
    const e = r.exceptionDetails.exception?.description ?? r.exceptionDetails.text
    process.stderr.write(`${e}\n`)
    throw new Error(e.split('\n')[0].replace(/^Error: /, '')) // the message alone; the stack went to stderr
  }
  return r.result.value
}

await cdp('Runtime.enable')
await cdp('Runtime.addBinding', { name: '__bake' })
await cdp('Page.navigate', { url: `${origin}/__headless/page` }) // returns once the new document commits
const gpu = await cdp('Runtime.evaluate', { expression: `navigator.gpu?.requestAdapter().then(a => a && [a.info.vendor, a.info.architecture, a.info.isFallbackAdapter ? 'software' : 'hardware'].join(' '))`, awaitPromise: true, returnByValue: true })
process.stderr.write(`headless WebGPU: ${gpu.result.value ?? 'no adapter'}\n`)

async function handle(req: any) {
  if (req.list) return call('p.list()')
  const { id, input = '', out, options = {} } = req.run ?? {}
  if (!id || !out) throw new Error('expected {"run":{"id","input","out","options"}}')
  Object.assign(job, { input, out })
  return call(`p.run(${JSON.stringify(id)}, ${JSON.stringify(input)}, ${JSON.stringify(options ?? {})})`)
}

let queue = Promise.resolve()
let jobs = 0
let running = 0 // the job in flight, 0 when idle
for await (const line of { [Symbol.asyncIterator]: () => lines }) {
  if (!line.trim()) continue
  let req: any
  try { req = JSON.parse(line) }
  catch (e) { process.stdout.write(`${JSON.stringify({ error: String(e) })}\n`); continue }
  if (req.cancel) {
    const job = running
    call('p.cancel()').catch(() => {})
    setTimeout(async () => {
      if (!job || running !== job) return
      process.stderr.write('the bake ignored cancel for 10 s: stopping\n')
      await close()
      process.exit(1)
    }, 10_000).unref()
    continue
  }
  const job = ++jobs
  queue = queue
    .then(() => { running = job; return handle(req) })
    .then(ok => ({ ok }), e => ({ error: String(e?.message ?? e) }))
    .then((reply) => { running = 0; process.stdout.write(`${JSON.stringify(reply)}\n`) })
}
await queue
await close()
