import { cameraPosition, dot, float, floor, instanceIndex, int, ivec2, max, mix, mod, normalize, positionGeometry, positionWorld, pow, reflect, smoothstep, textureLoad, time, uniform, uv, varying, vec3 } from 'three/tsl'
import { DataArrayTexture, FloatType, Mesh, MeshBasicNodeMaterial, NearestFilter, PlaneGeometry } from 'three/webgpu'
import { useRafFn } from '@vueuse/core'
import { onBeforeUnmount, type Ref, ref, watch } from 'vue'
import { useViewport } from '../../../../src/composables/useViewport'

// shortcut: three's TSL typings reject valid node unions; node glue here is typed loosely
type N = any
export interface OceanReport { size: number, patch: number, frames: number, period: number, disp: string, normal: string }
export type OceanMode = 'shaded' | 'normal' | 'wire'

/** 3×3 instances of the baked tile (seams would show between them), displaced on the GPU and played at the loop's rate. */
export function useOceanView(canvas: Ref<HTMLCanvasElement | undefined>, report: Ref<OceanReport | undefined>, url: (file: string) => string, mode: Ref<OceanMode>) {
  const vp = useViewport(canvas, ref(''))
  const normals = uniform(0)
  let mesh: Mesh<PlaneGeometry, MeshBasicNodeMaterial> | undefined
  let textures: DataArrayTexture[] = []
  useRafFn(() => mesh && vp.invalidate())

  function clear() {
    if (mesh) vp.scene.remove(mesh)
    mesh?.geometry.dispose()
    mesh?.material.dispose()
    textures.forEach(t => t.dispose())
    mesh = undefined
  }

  watch(report, async (r) => {
    clear()
    if (!r) return
    const { size: n, patch: L, frames } = r
    const buffers = await Promise.all([r.disp, r.normal].map(async f => (await fetch(url(f))).arrayBuffer()))
    if (r !== report.value) return
    textures = buffers.map((b) => {
      const t = new DataArrayTexture(new Float32Array(b), n, n, frames)
      t.type = FloatType
      t.magFilter = t.minFilter = NearestFilter
      t.needsUpdate = true
      return t
    })
    const layer: N = frames > 1 ? int(mod(floor(time.mul(frames / r.period)), frames)) : int(0)
    // PlaneGeometry's vertices sit on texel centres i/n; v runs bottom-up, rows run along +z
    const g: N = uv()
    const texel = ivec2(mod(floor(g.x.mul(n).add(0.5)), n) as N, mod(floor(float(1).sub(g.y).mul(n).add(0.5)), n) as N)
    const at = (t: DataArrayTexture): N => (textureLoad(t, texel) as N).depth(layer)
    const tile: N = float(instanceIndex)
    const offset = vec3(mod(tile, 3).sub(1), 0, floor(tile.div(3)).sub(1)).mul(L)
    const m = new MeshBasicNodeMaterial()
    m.positionNode = positionGeometry.add(at(textures[0]).xyz).add(offset)
    const nv: N = varying(at(textures[1]))
    const nw: N = normalize(nv.xyz)
    const v: N = normalize(cameraPosition.sub(positionWorld))
    const fresnel = float(0.02).add(pow(float(1).sub(max(dot(nw, v), 0)), 5).mul(0.98))
    const spec = pow(max(dot(reflect(v.negate(), nw), normalize(vec3(-0.4, 0.35, -0.8))), 0), 400).mul(6)
    const foam = float(1).sub(smoothstep(0.1, 0.9, nv.w))
    const water = mix(mix(vec3(0.01, 0.07, 0.12), vec3(0.5, 0.68, 0.85), fresnel).add(spec), vec3(0.9), foam)
    m.colorNode = mix(water, nw.mul(0.5).add(0.5), normals)
    m.wireframe = mode.value === 'wire'
    const geo = new PlaneGeometry(L, L, n, n).rotateX(-Math.PI / 2)
    mesh = Object.assign(new Mesh(geo, m), { count: 9, frustumCulled: false })
    vp.scene.add(mesh)
    vp.camera.position.set(L * 0.9, L * 0.45, L * 0.9)
    vp.camera.near = L / 1000
    vp.camera.far = L * 20
    vp.camera.updateProjectionMatrix()
  }, { immediate: true })

  watch(mode, (v) => {
    normals.value = v === 'normal' ? 1 : 0
    if (mesh) {
      mesh.material.wireframe = v === 'wire'
      mesh.material.needsUpdate = true
    }
  }, { immediate: true })

  onBeforeUnmount(clear)
  return vp
}
