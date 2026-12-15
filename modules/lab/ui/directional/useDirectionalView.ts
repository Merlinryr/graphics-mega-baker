import { abs, attribute, bitangentLocal, color, float, max, mix, modelWorldMatrixInverse, normalLocal, normalWorld, screenUV, step, tangentLocal, texture, uniform, uv, vec3, vec4 } from 'three/tsl'
import { ArrowHelper, Box3, BufferAttribute, type BufferGeometry, DataTexture, FloatType, LinearFilter, type Material, type Mesh, MeshBasicNodeMaterial, RGBAFormat, Vector3 } from 'three/webgpu'
import { type Ref, watch } from 'vue'
import tokens from '../../../../docs/design-rules/tokens.json'
import { useViewport } from '../../../../src/composables/useViewport'
import type { Encoding } from './basis'
import { type Live, STRIDE } from './bake'

/** What a wipe side shows: one encoding, or `source` (same lighting, nothing baked: the before). */
export type Side = Encoding | 'source'
export type Layout = 'single' | 'wipe' | 'difference'
/** `light`: f toward the light, times n·l. `normal`: f toward the vertex normal (what AO shows). */
export type Probe = 'light' | 'normal'
export interface ViewState { layout: Layout, a: Side, b: Side, probe: Probe, space: 'object' | 'tangent', light: number[], wipe: number }

const primary = tokens.colors.primary
const ATTRS = [['_vis_sh0', 4, 0], ['_vis_sh1', 4, 4], ['_vis_sh2', 1, 8], ['_vis_axp', 3, 9], ['_vis_axn', 3, 12]] as const

// TSL node graphs are typed as `any`: three's node typings reject these mixed float/vec3 expressions
interface Coeffs { a: any, b: any, c8: any, axp: any, axn: any }
function reading(e: Side, d: any, c: Coeffs): any {
  if (e === 'source') return float(1)
  if (e === 'axis6') return d.mul(d).dot(mix(c.axn, c.axp, step(0, d)))
  const { x, y, z } = d
  const l1 = c.a.x.mul(0.282095).add(c.a.y.mul(y).add(c.a.z.mul(z)).add(c.a.w.mul(x)).mul(0.488603))
  if (e === 'sh1') return l1
  return l1.add(c.b.x.mul(x.mul(y)).add(c.b.y.mul(y.mul(z))).add(c.b.w.mul(x.mul(z))).mul(1.092548))
    .add(c.b.z.mul(z.mul(z).mul(3).sub(1)).mul(0.315392))
    .add(c.c8.mul(x.mul(x).sub(y.mul(y))).mul(0.546274))
}

/** Meshes with their own geometry, in scene order: GLTFLoader builds them in the order `scene.ts` gathers parts. */
function geometries(root: any) {
  const out: BufferGeometry[] = []
  root?.traverse((o: Mesh) => { if (o.isMesh && !out.includes(o.geometry)) out.push(o.geometry) })
  return out
}

/**
 * The directional baker's viewport: the source mesh, shaded from the baked values (per vertex or per texel) as they
 * stream in, without reloading the model or moving the camera. One side, a wipe between two, or their difference.
 */
export function useDirectionalView(canvas: Ref<HTMLCanvasElement | undefined>, glb: Ref<string>, values: Ref<Live | undefined>, state: Ref<ViewState>) {
  const vp = useViewport(canvas, glb)
  const light = uniform(new Vector3(0, 1, 0))
  const split = uniform(0.5)
  const originals = new WeakMap<Mesh, Material>()
  let maps: DataTexture[] = []
  let arrow: ArrowHelper | undefined
  let applied = '' // shape of the values the materials were built for: a new shape needs new materials

  /** Writes values into vertex attributes or textures; returns whether the materials must be rebuilt. */
  function apply(v: Live) {
    const shape = `${v.output}:${v.output === 'texture' ? v.res : v.counts.join(',')}:${v.uv}`
    if (v.output === 'vertex') {
      const geos = geometries(vp.loaded.value)
      if (geos.length !== v.counts.length || geos.some((g, i) => g.attributes.position.count !== v.counts[i])) return false // another model than the bake's
      let start = 0
      geos.forEach((g, i) => {
        for (const [name, size, from] of ATTRS) {
          const data = Float32Array.from({ length: v.counts[i] * size }, (_, k) => v.values[(start + Math.floor(k / size)) * STRIDE + from + (k % size)])
          const at = g.getAttribute(name) as BufferAttribute | undefined
          if (at?.array.length === data.length) { (at.array as Float32Array).set(data); at.needsUpdate = true }
          else g.setAttribute(name, new BufferAttribute(data, size))
        }
        start += v.counts[i]
      })
    }
    else {
      const n = v.res * v.res
      const planes = [0, 1, 2, 3].map(t => Float32Array.from({ length: n * 4 }, (_, k) => t * 4 + (k % 4) < STRIDE ? v.values[Math.floor(k / 4) * STRIDE + t * 4 + (k % 4)] : 1))
      if (maps[0]?.image.width === v.res) planes.forEach((p, t) => { maps[t].image.data = p; maps[t].needsUpdate = true })
      else {
        maps.forEach(m => m.dispose())
        maps = planes.map((p) => { const t = new DataTexture(p, v.res, v.res, RGBAFormat, FloatType); t.magFilter = t.minFilter = LinearFilter; t.needsUpdate = true; return t })
      }
    }
    const changed = shape !== applied
    applied = shape
    return changed
  }

  function coeffs(): Coeffs | undefined {
    const v = values.value
    if (!v || !applied) return
    if (v.output === 'vertex') return { a: attribute('_vis_sh0', 'vec4'), b: attribute('_vis_sh1', 'vec4'), c8: attribute('_vis_sh2', 'float'), axp: attribute('_vis_axp', 'vec3'), axn: attribute('_vis_axn', 'vec3') }
    const st = uv(v.uv === 'TEXCOORD_1' ? 1 : 0)
    const [t0, t1, t2, t3] = maps.map(m => texture(m, st))
    return { a: t0, b: t1, c8: t2.x, axp: t2.yzw, axn: t3.xyz }
  }

  function shade() {
    const s = state.value
    const c = coeffs()
    const local = (w: any): any => {
      const l: any = modelWorldMatrixInverse.mul(vec4(w, 0)).xyz.normalize()
      return s.space === 'tangent' ? vec3(l.dot(tangentLocal), l.dot(bitangentLocal), l.dot(normalLocal)) : l
    }
    const dir = s.probe === 'light' ? local(light) : s.space === 'tangent' ? vec3(0, 0, 1) : normalLocal
    const lit = (e: Side) => {
      const f = reading(e, dir, c!).clamp(0, 1)
      return s.probe === 'light' ? f.mul(max(normalWorld.dot(light), 0)).mul(0.9).add(f.mul(0.1)) : f
    }
    vp.loaded.value?.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      if (!originals.has(mesh)) originals.set(mesh, mesh.material as Material)
      if (mesh.material !== originals.get(mesh)) (mesh.material as Material).dispose()
      if (!c) return void (mesh.material = originals.get(mesh)!) // nothing baked for this model yet
      const mat = new MeshBasicNodeMaterial()
      mat.colorNode = s.layout === 'single'
        ? vec3(lit(s.a))
        : s.layout === 'wipe'
          ? vec3(mix(lit(s.a), lit(s.b), step(split, screenUV.x)))
          : mix(color(tokens.colors.background), color(primary), abs(reading(s.a, dir, c).sub(reading(s.b, dir, c))).mul(4).clamp(0, 1))
      mesh.material = mat
    })
    vp.invalidate()
  }

  function pointer() {
    if (arrow) vp.scene.remove(arrow)
    arrow?.dispose()
    arrow = undefined
    const root = vp.loaded.value
    if (!root || state.value.probe !== 'light') return vp.invalidate()
    const d = new Vector3(...state.value.light)
    const box = new Box3().setFromObject(root)
    const size = box.getSize(new Vector3()).length() * 0.25
    arrow = new ArrowHelper(d.clone().negate(), box.getCenter(new Vector3()).addScaledVector(d, size * 2.5), size, Number.parseInt(primary.slice(1), 16), size * 0.15, size * 0.08)
    vp.scene.add(arrow)
    vp.invalidate()
  }

  watch(vp.loaded, () => { applied = ''; if (values.value) apply(values.value); shade(); pointer() })
  watch(values, (v) => { if (!v || !vp.loaded.value) return; if (apply(v)) shade(); else vp.invalidate() })
  watch(() => { const s = state.value; return `${s.layout} ${s.a} ${s.b} ${s.probe} ${s.space}` }, () => { shade(); pointer() })
  watch(() => state.value.light, (l) => { light.value.set(l[0], l[1], l[2]); pointer() }, { immediate: true })
  watch(() => state.value.wipe, (w) => { split.value = w; vp.invalidate() }, { immediate: true })
  return vp
}
