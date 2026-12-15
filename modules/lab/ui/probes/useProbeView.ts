import { convertFileSrc } from '@tauri-apps/api/core'
import { cameraPosition, color, diffuseColor, float, floor, instanceIndex, ivec2, mod, normalWorld, positionWorld, select, textureLoad, uniform, vec3 } from 'three/tsl'
import { AgXToneMapping, Box3, BufferGeometry, Color, DataTexture, DataUtils, type DirectionalLight, DoubleSide, Float32BufferAttribute, type HemisphereLight, HalfFloatType, InstancedMesh, LinearFilter, LineBasicMaterial, LineSegments, type Material, Mesh, MeshBasicNodeMaterial, type MeshStandardMaterial, MeshStandardNodeMaterial, Object3D, PlaneGeometry, RGBAFormat, RGFormat, SphereGeometry, Vector3 } from 'three/webgpu'
import { computed, onBeforeUnmount, type Ref, ref, shallowRef, watch } from 'vue'
import tokens from '../../../../docs/design-rules/tokens.json'
import { useBaker } from '../../../../src/composables/useBaker'
import { useViewport } from '../../../../src/composables/useViewport'
import { defaults } from '../../../../src/utils/schema'
import type { Sky } from '../../../../src/utils/sh'
import probes, { bakeVolume, loadVolume } from './bake'
import { atlasSize, DEP, IRR, probePosition, type Volume } from './ddgi'
import { demoDocument, gather } from './scene'
import { ddgiIrradiance, ddgiProbeIrradiance, type DDGITextures } from './tsl'

// shortcut: three's TSL typings reject valid node unions; node glue here is typed loosely
type N = any
export type Lighting = 'probes' | 'flat' | 'indirect'
export type Overlay = 'none' | 'probes' | 'slice'
export interface ViewState { lighting: Lighting, overlay: Overlay, visibility: boolean, slice: number, exposure: number }
type Shown = { url: string, vol: Volume, sky: Sky, stats?: Record<string, any> }

// the example is baked once per session, on first view
let demo: Promise<Shown> | undefined
const bakeDemo = () => demo ??= (async () => {
  const doc = await demoDocument()
  const { WebIO } = await import('@gltf-transform/core')
  const url = URL.createObjectURL(new Blob([await new WebIO().writeBinary(doc) as BlobPart], { type: 'model/gltf-binary' }))
  const o = defaults(probes.info.options)
  const { vol, stats } = await bakeVolume(gather(doc, o.albedo as number), o, () => new Promise(r => requestAnimationFrame(() => r())), () => {})
  return { url, vol, sky: stats.sky, stats }
})()

/** What the Screen shows: the last bake's volume over its input, else the example room baked in-app when asked for, else nothing. */
export function useProbeSource() {
  const { report, input, outUrl, run, example } = useBaker()
  const status = ref<'idle' | 'loading' | 'demo' | 'baked' | 'error'>('idle')
  const error = ref('')
  const shown = shallowRef<Shown>()
  watch([report, run, example], async () => {
    const r = report.value
    status.value = 'loading'
    try {
      if (r?.data.layout && r.input === input.value) {
        shown.value = { url: convertFileSrc(r.input), vol: await loadVolume(f => `${outUrl(f)}?r=${run.value}`), sky: r.data.sky, stats: r.data }
        status.value = 'baked'
      }
      else if (example.value) {
        shown.value = await bakeDemo()
        status.value = 'demo'
      }
      else {
        shown.value = undefined
        status.value = 'idle'
      }
    }
    catch (e) {
      demo = undefined
      error.value = String(e instanceof Error ? e.message : e)
      status.value = 'error'
    }
  }, { immediate: true })
  return { status, error, shown }
}

function half(data: Float32Array, w: number, h: number, rg: boolean, linear: boolean) {
  const h16 = new Uint16Array(data.length)
  for (let i = 0; i < data.length; i++) h16[i] = DataUtils.toHalfFloat(data[i])
  const t = new DataTexture(h16, w, h, rg ? RGFormat : RGBAFormat, HalfFloatType)
  if (linear) t.magFilter = t.minFilter = LinearFilter
  t.needsUpdate = true
  return t
}

/** The scene shaded by the probe volume (or by a flat sky, or the volume alone), probe spheres and a slice through the volume. */
export function useProbeView(canvas: Ref<HTMLCanvasElement | undefined>, shown: Ref<Shown | undefined>, s: ViewState) {
  const vp = useViewport(canvas, computed(() => shown.value?.url ?? ''))
  const hemi = vp.scene.children.find(o => (o as HemisphereLight).isHemisphereLight) as HemisphereLight
  const sun = vp.scene.children.find(o => (o as DirectionalLight).isDirectionalLight) as DirectionalLight
  vp.scene.add(sun.target)
  const vis = uniform(1)
  const overlay = new Object3D()
  vp.scene.add(overlay)
  const originals = new WeakMap<Mesh, Material>()
  let tex: DDGITextures | undefined

  function upload(v: Volume) {
    const l = v.layout
    tex && Object.values(tex).forEach(t => t.dispose())
    tex = {
      irradiance: half(v.irradiance, ...(atlasSize(l, IRR) as [number, number]), false, true),
      depth: half(v.depth, ...(atlasSize(l, DEP) as [number, number]), true, true),
      probes: half(v.probes, l.counts[0] * l.counts[1], l.counts[2], false, false),
    }
  }

  function light() {
    const v = shown.value
    const root = vp.loaded.value
    const r = vp.renderer()
    if (!v || !root || !r) return
    r.toneMapping = AgXToneMapping
    r.toneMappingExposure = s.exposure
    r.shadowMap.enabled = true
    const box = new Box3().setFromObject(root)
    const c = box.getCenter(new Vector3())
    const rad = box.getSize(new Vector3()).length() / 2
    sun.position.copy(c).addScaledVector(new Vector3(...v.sky.sunDir), rad * 2)
    sun.target.position.copy(c)
    sun.castShadow = true
    Object.assign(sun.shadow.camera, { left: -rad, right: rad, top: rad, bottom: -rad, near: rad * 0.1, far: rad * 4 })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.normalBias = rad * 0.002
    sun.intensity = s.lighting === 'indirect' ? 0 : v.sky.sun[0]
    hemi.intensity = s.lighting === 'flat' ? 1 : 0 // "without": the flat sky ambient a scene gets with no probes
    hemi.color.setRGB(...(v.sky.zenith.map((z, k) => Math.PI * (z + v.sky.horizon[k]) / 2) as [number, number, number]))
    hemi.groundColor.setRGB(...(v.sky.ground.map(g => Math.PI * g) as [number, number, number]))
    root.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      if (!originals.has(mesh)) originals.set(mesh, mesh.material as Material)
      const src = originals.get(mesh) as MeshStandardMaterial
      if (mesh.material !== src) (mesh.material as Material).dispose()
      mesh.castShadow = mesh.receiveShadow = true
      if (s.lighting === 'flat') return void (mesh.material = src)
      const m = new MeshStandardNodeMaterial({ color: src.color, map: src.map, vertexColors: src.vertexColors, roughness: src.roughness ?? 1, metalness: src.metalness ?? 0, normalMap: src.normalMap })
      m.emissiveNode = diffuseColor.rgb.mul(ddgiIrradiance(v.vol.layout, tex!, positionWorld, normalWorld, cameraPosition.sub(positionWorld).normalize(), vis))
      mesh.material = m
    })
    vp.invalidate()
  }

  function draw() {
    overlay.children.forEach((o) => { (o as Mesh).geometry.dispose(); ((o as Mesh).material as Material).dispose() })
    overlay.clear()
    const v = shown.value
    if (!v || !tex || s.overlay === 'none') return vp.invalidate()
    const l = v.vol.layout
    const P = v.vol.probes.length / 4
    if (s.overlay === 'probes') {
      const spheres = new InstancedMesh(new SphereGeometry(0.12 * Math.min(...l.spacing), 16, 12), new MeshBasicNodeMaterial(), P)
      const lines: number[] = []
      const [at, home, m] = [new Object3D(), [0, 0, 0], [0, 0, 0]]
      for (let p = 0; p < P; p++) {
        probePosition(l, p, home)
        for (let k = 0; k < 3; k++) m[k] = home[k] + v.vol.probes[p * 4 + k]
        at.position.set(m[0], m[1], m[2])
        at.updateMatrix()
        spheres.setMatrixAt(p, at.matrix)
        if (m.some((x, k) => x !== home[k])) lines.push(...home, ...m)
      }
      const i: N = float(instanceIndex)
      const W = l.counts[0] * l.counts[1]
      const [col, row]: N[] = [mod(i, W), floor(i.div(W))]
      ;(spheres.material as MeshBasicNodeMaterial).colorNode = select(textureLoad(tex.probes, ivec2(col, row)).w.lessThan(0.5), color(tokens.colors.destructive), ddgiProbeIrradiance(l, tex, col, row, normalWorld))
      const offsets = new LineSegments(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(lines, 3)), new LineBasicMaterial({ color: new Color(tokens.colors.primary) }))
      overlay.add(spheres, offsets)
    }
    else {
      const size = l.counts.map((c, k) => c * l.spacing[k])
      const plane = new Mesh(new PlaneGeometry(size[0], size[2]).rotateX(-Math.PI / 2), new MeshBasicNodeMaterial({ side: DoubleSide }))
      ;(plane.material as MeshBasicNodeMaterial).colorNode = ddgiIrradiance(l, tex, positionWorld, vec3(0, 1, 0), vec3(0, 1, 0), vis)
      plane.position.set(l.origin[0] - l.spacing[0] / 2 + size[0] / 2, 0, l.origin[2] - l.spacing[2] / 2 + size[2] / 2)
      overlay.add(plane)
      slice()
    }
    vp.invalidate()
  }

  function slice() {
    const v = shown.value
    const plane = overlay.children[0]
    if (!v || s.overlay !== 'slice' || !plane) return
    const l = v.vol.layout
    plane.position.y = l.origin[1] - l.spacing[1] / 2 + s.slice * l.counts[1] * l.spacing[1]
    vp.invalidate()
  }

  watch([shown, vp.loaded], () => { if (shown.value) upload(shown.value.vol); light(); draw() })
  watch(() => s.lighting, light)
  watch(() => s.overlay, draw)
  watch(() => s.slice, slice)
  watch(() => [s.visibility, s.exposure], () => {
    vis.value = s.visibility ? 1 : 0
    const r = vp.renderer()
    if (r) r.toneMappingExposure = s.exposure
    vp.invalidate()
  }, { immediate: true })
  onBeforeUnmount(() => tex && Object.values(tex).forEach(t => t.dispose()))
  return vp
}
