import { cameraWorldMatrix, color, float, floor, fract, mix, mod, normalMap, normalWorld, screenUV, step, texture, uniform, uv, vec3, vec4 } from 'three/tsl'
import { ArrowHelper, Box3, DataTexture, DataUtils, Group, HalfFloatType, LinearFilter, Mesh, MeshBasicNodeMaterial, type MeshStandardMaterial, RGBAFormat, SphereGeometry, SRGBColorSpace, Vector3 } from 'three/webgpu'
import { type Ref, shallowRef, watch } from 'vue'
import { useViewport } from '../../../../src/composables/useViewport'
import tokens from '../../../../docs/design-rules/tokens.json'
import { sunDir } from './bake'

const primary = Number.parseInt(tokens.colors.primary.slice(1), 16)

// shortcut: three's TSL typings reject valid colour/vec3 node unions; node glue in this file is typed loosely
type N = any

export type LightView = 'lit' | 'irradiance' | 'flat' | 'compare' | 'uv2' | 'glb'
/** A bake's partial lightmap (see bake.ts `live`): RGBA8 E/π, Reinhard + gamma, on UV channel `uv` (-1: no matching UVs on the source). */
export interface LivePreview { res: number, pixels: Uint8Array, uv: number, samples: number, total: number }

const K = [0.886227, 1.023328, 0.858086, 0.247708, 0.429043] // three's SH irradiance constants

// 12 floats per texel (c0..c3 rgb) → four half-float RGBA textures, one per coefficient
function lightmapTextures(data: Float32Array, res: number) {
  return [0, 1, 2, 3].map((c) => {
    const half = new Uint16Array(res * res * 4)
    for (let i = 0; i < res * res; i++) {
      for (let k = 0; k < 3; k++) half[i * 4 + k] = DataUtils.toHalfFloat(data[i * 12 + c * 3 + k])
      half[i * 4 + 3] = DataUtils.toHalfFloat(1)
    }
    const t = new DataTexture(half, res, res, RGBAFormat, HalfFloatType)
    t.magFilter = t.minFilter = LinearFilter
    t.channel = 1
    t.needsUpdate = true
    return t
  })
}

/**
 * The light baker's editor: the viewport shows the scene (the source before a bake, the baked GLB after),
 * shaded per pixel from the SH lightmap, with probe spheres and the sun direction. Everything editable lives in the options.
 */
export function useLightEditor(canvas: Ref<HTMLCanvasElement | undefined>, glb: Ref<string>, files: Ref<{ lightmap?: string, probes?: string, res: number, dims?: number[], bounds?: number[][] } | undefined>, options: Ref<Record<string, any>>, view: Ref<LightView>, exposure: Ref<number>, showProbes: Ref<boolean>, partial: Ref<LivePreview | undefined>, wipe: Ref<number>) {
  const vp = useViewport(canvas, glb)
  const exp = uniform(1)
  const split = uniform(0.5) // compare view: L0 left of it, SH right
  const maps = shallowRef<DataTexture[]>()
  const helpers = new Group()
  vp.scene.add(helpers)
  const originals = new WeakMap<Mesh, MeshStandardMaterial>()

  // live preview while baking: E/π so far, Reinhard + gamma packed (see PREVIEW), updated in place
  let liveTex: DataTexture | undefined
  function liveTexture(p: LivePreview) {
    const fresh = !liveTex || liveTex.image.width !== p.res
    if (fresh) {
      liveTex?.dispose()
      liveTex = new DataTexture(p.pixels, p.res, p.res, RGBAFormat)
      liveTex.colorSpace = SRGBColorSpace
      liveTex.magFilter = liveTex.minFilter = LinearFilter
    }
    else {
      liveTex!.image.data = p.pixels
    }
    liveTex!.channel = p.uv
    liveTex!.needsUpdate = true
    return fresh
  }

  function shade() {
    const root = vp.loaded.value
    if (!root) return
    const m = maps.value
    const p = partial.value
    root.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      if (!originals.has(mesh)) originals.set(mesh, mesh.material as MeshStandardMaterial)
      const src = originals.get(mesh)!
      if (mesh.material !== src) (mesh.material as MeshBasicNodeMaterial).dispose()
      const live = !m && p && p.uv >= 0 ? liveTex : undefined
      if (view.value === 'glb' || (!m && !live)) return void (mesh.material = src)
      // SH is evaluated with the normal-mapped normal: that is what a directional lightmap buys over a flat one
      const n = src.normalMap ? cameraWorldMatrix.mul(vec4(normalMap(texture(src.normalMap), uniform(src.normalScale)), 0)).xyz.normalize() : normalWorld
      const tint: N = view.value === 'irradiance' ? color(0xFFFFFF) : color(src.color)
      const albedo: N = tint.mul(view.value !== 'irradiance' && src.map ? texture(src.map).rgb : vec3(1))
      const tone = (e: N): N => { const h = albedo.mul(e).mul(exp); return h.div(h.add(1)) } // Reinhard: HDR must roll off, not clip
      const mat = new MeshBasicNodeMaterial()
      if (m) {
        const c = m.map(t => texture(t, uv(1)).rgb)
        const l0: N = c[0].mul(K[0] / Math.PI)
        const sh = l0.add(c[1].mul(n.y).add(c[2].mul(n.z)).add(c[3].mul(n.x)).mul(K[1] / Math.PI))
        const cell = floor(uv(1).mul(files.value!.res / 4))
        const checker = vec3(fract(uv(1).x.mul(8)), fract(uv(1).y.mul(8)), float(mod(cell.x.add(cell.y), 2).mul(0.5).add(0.25)))
        mat.colorNode = { lit: tone(sh), irradiance: tone(sh), flat: tone(l0), compare: mix(tone(l0), tone(sh), step(split, screenUV.x)), uv2: checker, glb: tone(sh) }[view.value]
      }
      else {
        const l = texture(live!, uv(p!.uv)).rgb.min(0.99)
        mat.colorNode = tone(l.div(l.oneMinus())) // undo the preview's Reinhard to get E/π back
      }
      mesh.material = mat
    })
    vp.invalidate()
  }

  function probes(data?: Float32Array) {
    helpers.traverse(o => (o as Mesh).isMesh && ((o as Mesh).geometry.dispose(), ((o as Mesh).material as MeshBasicNodeMaterial).dispose()))
    helpers.clear()
    const f = files.value
    if (data && f?.dims && f.bounds && showProbes.value) {
      const [lo, hi] = f.bounds
      const size = Math.hypot(...hi.map((h, k) => h - lo[k])) * 0.02
      const geo = new SphereGeometry(size, 16, 12)
      // shortcut: one material per probe (coefficients as constants); move to one instanced material past 512 probes
      const n = Math.min(512, data.length / 27)
      for (let p = 0; p < n; p++) {
        const c = Array.from({ length: 9 }, (_, i) => vec3(...Array.from(data.subarray(p * 27 + i * 3, p * 27 + i * 3 + 3))))
        const { x, y, z } = normalWorld
        const irr = c[0].mul(K[0])
          .add(c[1].mul(y).add(c[2].mul(z)).add(c[3].mul(x)).mul(K[1]))
          .add(c[4].mul(x.mul(y)).add(c[5].mul(y.mul(z))).add(c[7].mul(x.mul(z))).mul(K[2]))
          .add(c[6].mul(z.mul(z).mul(3).sub(1)).mul(K[3]))
          .add(c[8].mul(x.mul(x).sub(y.mul(y))).mul(K[4]))
        const mat = new MeshBasicNodeMaterial()
        const hdr = irr.div(Math.PI).mul(exp)
        mat.colorNode = hdr.div(hdr.add(1))
        const sphere = new Mesh(geo, mat)
        const [ix, iy, iz] = [p % f.dims[0], Math.floor(p / f.dims[0]) % f.dims[1], Math.floor(p / (f.dims[0] * f.dims[1]))]
        sphere.position.set(...[ix, iy, iz].map((v, k) => lo[k] + (hi[k] - lo[k]) * (v + 0.5) / f.dims![k]) as [number, number, number])
        helpers.add(sphere)
      }
    }
    sun()
  }

  function sun() {
    helpers.children.filter(c => (c as ArrowHelper).type === 'ArrowHelper').forEach(c => helpers.remove(c))
    const root = vp.loaded.value
    if (!root) return
    const d = new Vector3(...sunDir(options.value.sun_azimuth ?? 40, options.value.sun_elevation ?? 45))
    const box = new Box3().setFromObject(root)
    const center = box.getCenter(new Vector3())
    const size = box.getSize(new Vector3()).length() * 0.25
    // arrow from the sun toward the scene centre
    helpers.add(new ArrowHelper(d.clone().negate(), center.clone().addScaledVector(d, size * 2.5), size, primary, size * 0.15, size * 0.08))
    vp.invalidate()
  }

  let probeData: Float32Array | undefined
  watch(files, async (f, _, onCleanup) => {
    let stale = false
    onCleanup(() => { stale = true })
    maps.value?.forEach(t => t.dispose())
    maps.value = undefined
    probeData = undefined
    if (f?.lightmap) {
      const data = new Float32Array(await (await fetch(f.lightmap)).arrayBuffer())
      if (!stale) maps.value = lightmapTextures(data, f.res)
    }
    if (f?.probes) {
      const data = new Float32Array(await (await fetch(f.probes)).arrayBuffer())
      if (!stale) probeData = data
    }
    if (!stale) { shade(); probes(probeData) }
  }, { immediate: true })
  watch([vp.loaded, view], () => { shade(); probes(probeData) })
  watch(showProbes, () => probes(probeData))
  watch(() => [options.value.sun_azimuth, options.value.sun_elevation], sun)
  watch(exposure, (e) => { exp.value = e; vp.invalidate() }, { immediate: true })
  watch(wipe, (w) => { split.value = w; vp.invalidate() }, { immediate: true })
  // a new texture (first partial, new size) needs new materials; later partials only update its pixels
  watch(partial, (p) => { if (p && p.uv >= 0 && liveTex !== undefined && !liveTexture(p)) vp.invalidate(); else { if (p && p.uv >= 0) liveTexture(p); shade() } })

  return vp
}
