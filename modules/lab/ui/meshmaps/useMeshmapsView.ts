import { attribute, Break, Discard, float, Fn, If, Loop, materialColor, normalMap, parallaxDirection, texture, uniform, uv, vec2, vec3 } from 'three/tsl'
import { type Material, type Mesh, MeshStandardNodeMaterial, type MeshStandardMaterial, type Texture, TextureLoader, Vector3 } from 'three/webgpu'
import { computed, type Ref, watch } from 'vue'
import { useViewport } from '../../../../src/composables/useViewport'

export type Relief = 'normal' | 'pom' | 'silhouette'
export interface Bake { glb: string, height: string, cone: string, range: number }

/** UV units per scene unit, area-weighted over the mesh: turns a world depth into a UV offset. */
function uvPerUnit(meshes: Mesh[]) {
  let num = 0
  let den = 0
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()]
  for (const { geometry: g } of meshes) {
    const p = g.attributes.position
    const t = g.attributes.uv
    const idx = g.index?.array ?? Array.from({ length: p.count }, (_, i) => i)
    for (let i = 0; i < idx.length; i += 3) {
      const [i0, i1, i2] = [idx[i], idx[i + 1], idx[i + 2]]
      const world = b.fromBufferAttribute(p, i1).sub(a.fromBufferAttribute(p, i0)).cross(c.fromBufferAttribute(p, i2).sub(a)).length()
      const area = Math.abs((t.getX(i1) - t.getX(i0)) * (t.getY(i2) - t.getY(i0)) - (t.getX(i2) - t.getX(i0)) * (t.getY(i1) - t.getY(i0)))
      num += Math.sqrt(area / Math.max(world, 1e-20)) * world
      den += world
    }
  }
  return num / Math.max(den, 1e-20)
}

const STEPS = 64
/**
 * Relief on the low mesh from the meshmaps bake: relaxed cone stepping through the height (the low surface is the top
 * of the shell), a 6-step bisect for the one overshoot a relaxed cone allows, then the normal and AO maps at the hit.
 * Silhouette POM (Oliveira & Policarpo 2005): the per-vertex curvature bends the ray, k·s²/2 below the tangent plane
 * after s scene units, and a ray that rises out of the shell is discarded, so bumps break the outline.
 */
export function useMeshmapsView(canvas: Ref<HTMLCanvasElement | undefined>, bake: Ref<Bake | undefined>, mode: Ref<Relief>, depth: Ref<number>) {
  const glb = computed(() => bake.value?.glb ?? '')
  const vp = useViewport(canvas, glb)
  const originals = new WeakMap<Mesh, Material>()
  const scale = uniform(1)
  const range = uniform(1)
  const perUnit = uniform(1)
  const silhouette = uniform(0)
  let maps: Texture[] = []

  function build(m: MeshStandardMaterial, height: Texture, cone: Texture) {
    const k = attribute('_curvature', 'float')
    const depthUv = range.mul(perUnit).mul(scale)
    const hit = Fn(() => {
      const v = (parallaxDirection as any).normalize()
      // uv per unit of height descended; glTF bitangent points up the image (−v)
      const ray = vec2(v.x.negate(), v.y).div(v.z.max(0.08)).mul(depthUv)
      const rl = ray.length()
      const st = uv().toVar()
      const z: any = float(1).toVar()
      const last: any = vec3(uv(), 1).toVar()
      const out = float(0).toVar()
      const bend = (p: any, zz: any): any => { const s = p.sub(uv()).length().div(perUnit); return zz.add(k.mul(s).mul(s).mul(0.5).div(range).mul(silhouette)) }
      Loop(STEPS, () => {
        const zc = bend(st, z)
        If(zc.greaterThan(1.0005), () => { out.assign(1); Break() })
        const gap = zc.sub(texture(height, st).level(float(0)).r)
        If(gap.lessThan(0.002).or(z.lessThan(0)), () => { Break() })
        const c = texture(cone, st).level(float(0)).g.pow2()
        const dz = c.mul(gap).div(rl.add(c)).add(0.0005)
        last.assign(vec3(st, z))
        z.subAssign(dz)
        st.addAssign(ray.mul(dz))
      })
      const b = vec3(st, z).toVar()
      Loop(6, () => {
        const mid = last.add(b).mul(0.5)
        If(bend(mid.xy, mid.z).greaterThan(texture(height, mid.xy).level(float(0)).r), () => { last.assign(mid) }).Else(() => { b.assign(mid) })
      })
      return vec3(b.xy, out)
    })().toVar()
    const n = new MeshStandardNodeMaterial({ roughness: m.roughness, metalness: m.metalness })
    n.colorNode = Fn(() => {
      Discard(hit.z.greaterThan(0.5))
      const ao = m.aoMap ? texture(m.aoMap, hit.xy).r : float(1)
      return (m.map ? texture(m.map, hit.xy).mul(materialColor) : materialColor).mul(ao)
    })()
    n.color.copy(m.color)
    if (m.normalMap) n.normalNode = normalMap(texture(m.normalMap, hit.xy))
    return n
  }

  function shade() {
    const b = bake.value
    const meshes: Mesh[] = []
    vp.loaded.value?.traverse(o => (o as Mesh).isMesh && meshes.push(o as Mesh))
    if (!meshes.length || !b) return
    perUnit.value = uvPerUnit(meshes)
    range.value = b.range
    for (const mesh of meshes) {
      if (!originals.has(mesh)) originals.set(mesh, mesh.material as Material)
      if (mesh.material !== originals.get(mesh)) (mesh.material as Material).dispose()
      mesh.material = mode.value === 'normal' || maps.length < 2 ? originals.get(mesh)! : build(originals.get(mesh) as MeshStandardMaterial, maps[0], maps[1])
    }
    vp.invalidate()
  }

  async function load(b?: Bake) {
    maps.forEach(t => t.dispose())
    maps = []
    if (!b) return
    maps = await Promise.all([b.height, b.cone].map(u => new TextureLoader().loadAsync(u)))
    maps.forEach((t) => { t.flipY = false; t.needsUpdate = true })
    shade()
  }

  watch(bake, load, { immediate: true })
  watch([vp.loaded, mode], shade)
  watch(mode, m => { silhouette.value = m === 'silhouette' ? 1 : 0 }, { immediate: true })
  watch(depth, (d) => { scale.value = d; vp.invalidate() }, { immediate: true })
  return vp
}
