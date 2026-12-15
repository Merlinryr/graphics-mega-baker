// Port of octim-baker's web/demo/main.ts (three.js path): instanced impostor field, orbiting light, shading toggles and the
// debug panels (card, nearest-view strips, baked POVs), plus the source mesh beside the field to check silhouettes (M5 R4).
import { useEventListener, useRafFn } from '@vueuse/core'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import * as THREE from 'three/webgpu'
import { onScopeDispose, reactive, type Ref, ref, shallowRef, watch } from 'vue'
import { blendViews, decode, decodeImages, type Impostor, type ImpostorImages, nearestView, stripRow, viewDir } from './octim-web/decode'
import { createImpostorMaterial, OctimLoaderPlugin, setInstances } from './octim-web/three'

export type ViewStatus = 'idle' | 'loading' | 'ready' | 'error'
export const COUNTS = [1, 100, 2500, 10000, 100000, 1000000]
const BG = [0.114, 0.133, 0.188] as const

export function useImpostorView(canvas: Ref<HTMLCanvasElement | undefined>, cellCanvas: Ref<HTMLCanvasElement | undefined>, povCanvas: Ref<HTMLCanvasElement | undefined>, src: Ref<{ impostor: string, mesh?: string } | undefined>) {
  const s = reactive({ blend: true, strips: true, parallax: true, card: false, lightColor: '#ffd27a', intensity: 1, count: 1, spin: false, mesh: true, preview: true, pov: false })
  const status = ref<ViewStatus>('idle')
  const error = ref('')
  const stats = ref('')
  const cam = { yaw: 0.6, pitch: 0.25, dist: 0 }
  let renderer: THREE.WebGPURenderer | undefined
  const scene = new THREE.Scene()
  scene.background = new THREE.Color().setRGB(...BG, THREE.SRGBColorSpace)
  const camera = new THREE.PerspectiveCamera(0.8 * (180 / Math.PI), 1)
  const grid = new THREE.GridHelper(1, 20, 0x5A6478, 0x343C4E) // unit size, scaled to the instance field
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicNodeMaterial())
  const lamp = new THREE.PointLight(0xFFFFFF, 1, 0, 0) // old look: 0.35 ambient + 0.8 × intensity diffuse; three's Lambert divides by π
  bulb.add(lamp)
  scene.add(grid, bulb, new THREE.AmbientLight(0xFFFFFF, 0.35 * Math.PI))
  const loaded = shallowRef<{ imp: Impostor, images: ImpostorImages | null, mesh: THREE.Mesh, origin: THREE.Vector3, root: THREE.Object3D, source?: THREE.Object3D }>()
  let flags = ''

  function unload() {
    const old = loaded.value
    if (old) scene.remove(old.root, ...(old.source ? [old.source] : []))
    loaded.value = undefined
    status.value = 'idle'
  }

  async function load({ impostor, mesh: meshUrl }: { impostor: string, mesh?: string }) {
    status.value = 'loading'
    try {
      renderer ??= await (async () => { const r = new THREE.WebGPURenderer({ canvas: canvas.value, antialias: false }); await r.init(); return r })()
      const buffer = await (await fetch(impostor)).arrayBuffer()
      const imp = decode(buffer)
      const gltf = await new GLTFLoader().register(parser => new OctimLoaderPlugin(parser) as any).parseAsync(buffer, '')
      const source = meshUrl ? (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(await (await fetch(meshUrl)).arrayBuffer(), '')).scene : undefined
      unload()
      scene.add(gltf.scene, ...(source ? [source] : []))
      scene.updateMatrixWorld()
      const mesh = gltf.scene.getObjectByProperty('type', 'Mesh') as THREE.Mesh
      camera.near = imp.radius * 0.05
      camera.far = imp.radius * 400
      grid.position.set(imp.center[0], imp.center[1] - imp.radius, imp.center[2])
      bulb.scale.setScalar(imp.radius * 0.06)
      loaded.value = { imp, images: imp.version >= 2 ? null : await decodeImages(imp), mesh, origin: mesh.getWorldPosition(new THREE.Vector3()), root: gltf.scene, source }
      flags = ''
      cam.dist = 0
      applyInstances()
      status.value = 'ready'
    }
    catch (e) {
      error.value = String(e)
      status.value = 'error'
    }
  }

  function instances(imp: Impostor) {
    const n = Math.round(Math.sqrt(s.count))
    const step = imp.radius * 2.2
    const d: number[] = []
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) d.push(imp.center[0] + (i - (n - 1) / 2) * step, imp.center[1], imp.center[2] + (j - (n - 1) / 2) * step, 1)
    return { d: new Float32Array(d), n, step }
  }

  function applyInstances() { // demo instances are world capture centers; the mesh wants its local space
    const l = loaded.value
    if (!l) return
    const { d, n, step } = instances(l.imp)
    for (let i = 0; i < d.length; i += 4) { d[i] -= l.origin.x; d[i + 1] -= l.origin.y; d[i + 2] -= l.origin.z }
    setInstances(l.mesh, d)
    grid.scale.setScalar(Math.max(n, 2) * l.imp.radius * 2.2)
    l.source?.position.set(-((n - 1) / 2 + 1) * step, 0, 0) // beside the field, at the same height and scale
  }

  function frame() {
    const l = loaded.value
    const c = canvas.value
    if (!l || !renderer || !c || status.value !== 'ready') return
    const { imp } = l
    const key = `${s.blend}${s.strips}${s.parallax}${s.card}`
    if (key !== flags) { // options are compiled into the material
      flags = key;
      (l.mesh.material as THREE.Material).dispose()
      l.mesh.material = createImpostorMaterial(imp, l.mesh.userData.octimTextures, { blend: s.blend, strips: s.strips, parallax: s.parallax, debugCard: s.card })
    }
    if (l.source) l.source.visible = s.mesh
    if (s.spin) cam.yaw += 0.004
    const d = cam.dist || imp.radius * 4
    const t = imp.center
    const eye = [t[0] + d * Math.cos(cam.pitch) * Math.sin(cam.yaw), t[1] + d * Math.sin(cam.pitch), t[2] + d * Math.cos(cam.pitch) * Math.cos(cam.yaw)]
    const [w, h] = [Math.round(c.clientWidth * devicePixelRatio), Math.round(c.clientHeight * devicePixelRatio)]
    if (!w || !h) return
    if (c.width !== w || c.height !== h) renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    camera.position.fromArray(eye)
    camera.lookAt(...t)
    const a = performance.now() / 1500
    const field = grid.scale.x // orbit and height follow the instance field so far impostors are not lit at grazing angles
    const orbit = Math.max(imp.radius * 2, field * 0.3)
    bulb.position.set(t[0] + Math.cos(a) * orbit, t[1] + Math.max(imp.radius * 1.5, field * 0.25), t[2] + Math.sin(a) * orbit)
    bulb.scale.setScalar(imp.radius * 0.06 * Math.max(1, field / (imp.radius * 20)));
    (bulb.material as THREE.MeshBasicNodeMaterial).color.set(s.lightColor)
    lamp.color.set(s.lightColor)
    lamp.intensity = s.intensity * 0.8 * Math.PI
    renderer.render(scene, camera)
    const toward = eye.map((v, k) => v - t[k])
    stats.value = `${imp.grid}x${imp.grid} ${imp.layout}, R ${imp.radius.toFixed(2)}${s.preview ? drawCell(l.imp, l.images, toward) : ''}${s.pov ? drawPovs(l.imp, toward) : ''}`
  }

  /** Panel preview: the atlas cell of the view nearest to the camera, with its baked strips on top. */
  function drawCell(imp: Impostor, images: ImpostorImages | null, toward: number[]) {
    const el = cellCanvas.value
    if (!el) return ''
    const len = Math.hypot(...toward)
    const [i, j] = nearestView(imp, toward.map(v => v / len))
    const ctx = el.getContext('2d')!
    const W = el.width
    const n = imp.grid
    const view = j * n + i
    ctx.clearRect(0, 0, W, W)
    if (images) {
      const S = images.albedo.width / n
      ctx.drawImage(images.albedo, i * S, (n - 1 - j) * S, S, S, 0, 0, W, W) // j = 0 is the bottom image row
    }
    ctx.fillStyle = 'rgba(255,140,25,0.25)'
    ctx.strokeStyle = 'rgba(255,140,25,0.95)'
    ctx.lineWidth = 2
    let area = 0
    for (let row = 0; row < 8; row++) {
      const e = stripRow(imp, view, row)
      if (!e) continue
      area += (e[1] - e[0]) / 8
      const y = W * (1 - (row + 1) / 8)
      ctx.fillRect(e[0] * W, y, (e[1] - e[0]) * W, W / 8)
      ctx.strokeRect(e[0] * W + 1, y + 1, (e[1] - e[0]) * W - 2, W / 8 - 2)
    }
    return `\nview (${i},${j}), strips ${(area * 100).toFixed(0)}%`
  }

  /** Debug: the baked view directions on a unit sphere seen from a fixed angle, the camera direction (cyan),
   *  the 3 blended views (orange, size = weight) and the nearest one (white ring). Back-facing dots are dimmed. */
  function drawPovs(imp: Impostor, toward: number[]) {
    const el = povCanvas.value
    if (!el) return ''
    const ctx = el.getContext('2d')!
    const W = el.width
    const r = W * 0.36
    const len = Math.hypot(...toward)
    const d = toward.map(v => v / len)
    const [ca, sa, cb, sb] = [Math.cos(-0.9), Math.sin(-0.9), Math.cos(0.45), Math.sin(0.45)] // fixed yaw / pitch, ~90° off the default camera
    const project = ([x, y, z]: number[]) => {
      const x1 = x * ca - z * sa
      const z1 = x * sa + z * ca
      return { x: W / 2 + x1 * r, y: W * 0.6 - (y * cb - z1 * sb) * r, front: z1 * cb + y * sb >= -0.05 }
    }
    const n = imp.grid
    const at = (i: number, j: number) => project(viewDir(imp, i, j))
    const line = (a: { x: number, y: number }, b: { x: number, y: number }) => { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y) }
    ctx.clearRect(0, 0, W, W)
    ctx.lineWidth = 1
    ctx.strokeStyle = '#ffffff33' // equator
    ctx.beginPath()
    for (let k = 0; k <= 64; k++) { const p = project([Math.cos(k / 10.186), 0, Math.sin(k / 10.186)]); k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y) }
    ctx.stroke()
    ctx.strokeStyle = '#ffffff18' // grid neighbours
    ctx.beginPath()
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { if (i < n - 1) line(at(i, j), at(i + 1, j)); if (j < n - 1) line(at(i, j), at(i, j + 1)) }
    ctx.stroke()
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const p = at(i, j)
        ctx.fillStyle = p.front ? '#d8dde8' : '#d8dde855'
        ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3)
      }
    }
    const { cells, weights } = blendViews(imp, d)
    ctx.fillStyle = '#ff8c19'
    cells.forEach(([i, j], k) => { const p = at(i, j); ctx.beginPath(); ctx.arc(p.x, p.y, 2 + 8 * weights[k], 0, 7); ctx.fill() })
    const [ni, nj] = nearestView(imp, d)
    const np = at(ni, nj)
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 2
    ctx.beginPath(); ctx.arc(np.x, np.y, 12, 0, 7); ctx.stroke()
    const o = project([0, 0, 0])
    const c = project(d.map(v => v * 1.3))
    ctx.strokeStyle = ctx.fillStyle = '#4fd6ff'
    ctx.beginPath(); line(o, c); ctx.stroke()
    ctx.beginPath(); ctx.arc(c.x, c.y, 4, 0, 7); ctx.fill()
    return `\nblend ${cells.map(([i, j], k) => `(${i},${j}) ${weights[k].toFixed(2)}`).join('\n      ')}`
  }

  let drag: { x: number, y: number } | null = null
  useEventListener(canvas, 'pointerdown', (e: PointerEvent) => (drag = { x: e.clientX, y: e.clientY }))
  useEventListener('pointerup', () => (drag = null))
  useEventListener('pointermove', (e: PointerEvent) => {
    if (!drag) return
    cam.yaw -= (e.clientX - drag.x) * 0.01
    cam.pitch = Math.min(1.55, Math.max(-1.55, cam.pitch + (e.clientY - drag.y) * 0.01))
    drag = { x: e.clientX, y: e.clientY }
  })
  useEventListener(canvas, 'wheel', (e: WheelEvent) => {
    e.preventDefault()
    cam.dist = (cam.dist || (loaded.value?.imp.radius ?? 1) * 4) * (e.deltaY > 0 ? 1.1 : 0.9)
  }, { passive: false })

  watch(() => s.count, applyInstances)
  watch(() => [src.value, canvas.value] as const, ([v, c]) => c && (v ? load(v) : unload()), { immediate: true, deep: true })
  useRafFn(frame)
  onScopeDispose(() => renderer?.dispose())
  return { s, status, error, stats }
}
