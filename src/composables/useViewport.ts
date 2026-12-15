import type { Material, Mesh, Object3D } from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { Box3, Color, DirectionalLight, HemisphereLight, PerspectiveCamera, Scene, Vector3, WebGPURenderer } from 'three/webgpu'
import { onBeforeUnmount, onMounted, ref, type Ref, shallowRef, watch } from 'vue'
import tokens from '../../docs/design-rules/tokens.json'

export type ViewportStatus = 'empty' | 'loading' | 'ready' | 'error'

function dispose(root: Object3D) {
  root.traverse((o) => {
    const mesh = o as Mesh
    if (!mesh.isMesh) return
    mesh.geometry.dispose()
    for (const m of [mesh.material].flat() as Material[]) {
      Object.values(m).forEach(v => v?.isTexture && v.dispose())
      m.dispose()
    }
  })
}

function triangles(root: Object3D) {
  let n = 0
  root.traverse((o) => {
    const g = (o as Mesh).isMesh && (o as Mesh).geometry
    if (g) n += (g.index?.count ?? g.attributes.position.count) / 3
  })
  return Math.round(n)
}

export function useViewport(canvas: Ref<HTMLCanvasElement | undefined>, url: Ref<string>) {
  const status = ref<ViewportStatus>('empty')
  /** The loaded glTF scene, for callers that restyle or annotate it (then call `invalidate`). */
  const loaded = shallowRef<Object3D>()
  const stats = ref({ frameMs: 0, cpuMs: 0, tris: 0, backend: '' })

  const scene = new Scene()
  scene.background = new Color(tokens.colors.background)
  const sun = new DirectionalLight(0xffffff, 2)
  sun.position.set(3, 5, 2)
  scene.add(new HemisphereLight(0xffffff, 0x303038, 1.5), sun)
  const camera = new PerspectiveCamera(45, 1, 0.01, 1000)
  camera.position.set(2, 1.5, 3)

  let renderer: WebGPURenderer | undefined
  let controls: OrbitControls | undefined
  let observer: ResizeObserver | undefined
  let model: Object3D | undefined
  // resolves once the renderer is initialised, so a URL set before mount still loads (with KTX2 support detected)
  let markReady: () => void
  const ready = new Promise<void>((r) => { markReady = r })
  // render on change only: orbit (damped), resize or a new model; idle costs no GPU time
  let dirty = true
  // Both loaders find their bundled decoders themselves (new URL(..., import.meta.url)).
  const dracoLoader = new DRACOLoader()
  const ktx2Loader = new KTX2Loader()
  const loader = new GLTFLoader().setDRACOLoader(dracoLoader).setKTX2Loader(ktx2Loader).setMeshoptDecoder(MeshoptDecoder)

  function frame(root: Object3D) {
    const box = new Box3().setFromObject(root)
    const size = box.getSize(new Vector3()).length() || 1
    const center = box.getCenter(new Vector3())
    controls?.target.copy(center)
    camera.position.copy(center).add(new Vector3(0.6, 0.4, 1).normalize().multiplyScalar(size * 1.2))
    camera.near = size / 100
    camera.far = size * 100
    camera.updateProjectionMatrix()
    dirty = true
  }

  watch(url, async (u) => {
    if (model) {
      scene.remove(model)
      dispose(model)
      model = undefined
      loaded.value = undefined
    }
    stats.value.tris = 0
    dirty = true
    if (!u) return (status.value = 'empty')
    status.value = 'loading'
    try {
      await ready
      const gltf = await loader.loadAsync(u)
      if (u !== url.value) return dispose(gltf.scene)
      model = gltf.scene
      scene.add(model)
      frame(model)
      loaded.value = model
      stats.value.tris = triangles(model)
      status.value = 'ready'
    }
    catch (e) {
      console.error(e)
      if (u === url.value) status.value = 'error'
    }
  }, { immediate: true })

  onMounted(async () => {
    const el = canvas.value!
    const r = renderer = new WebGPURenderer({ canvas: el, antialias: true })
    r.setPixelRatio(devicePixelRatio)
    try {
      await r.init()
      ktx2Loader.detectSupport(r)
      markReady!()
    }
    catch (e) {
      console.error(e)
      status.value = 'error'
      return
    }
    stats.value.backend = (r.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL2'
    const c = controls = new OrbitControls(camera, el)
    c.enableDamping = true
    observer = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return // hidden tab: keep the last size, a 0×0 target is invalid
      r.setSize(el.clientWidth, el.clientHeight, false)
      camera.aspect = el.clientWidth / (el.clientHeight || 1)
      camera.updateProjectionMatrix()
      dirty = true
    })
    observer.observe(el)

    let last = performance.now()
    let frameMs = 0
    let cpuMs = 0
    let shown = last
    r.setAnimationLoop(() => {
      if (!el.clientWidth) return // tab hidden
      const t0 = performance.now()
      const prev = last
      last = t0
      if (!c.update() && !dirty) return (last = 0)
      dirty = false
      r.render(scene, camera)
      const t1 = performance.now()
      if (prev) frameMs += (t0 - prev - frameMs) * 0.05 // back-to-back renders only: idle ticks are not frame time
      cpuMs += (t1 - t0 - cpuMs) * 0.05
      if (t0 - shown > 250) {
        shown = t0
        Object.assign(stats.value, { frameMs, cpuMs })
      }
    })
  })

  onBeforeUnmount(() => {
    renderer?.setAnimationLoop(null)
    controls?.dispose()
    observer?.disconnect()
    if (model) dispose(model)
    dracoLoader.dispose()
    ktx2Loader.dispose()
    renderer?.dispose()
  })

  /** The renderer once mounted, for callers that need shadows or tone mapping. */
  return { status, stats, scene, camera, loaded, renderer: () => renderer, invalidate: () => { dirty = true } }
}
