import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import { attribute, float, Fn, floor, instancedBufferAttribute, instanceIndex, int, ivec2, mod, normalLocal, positionGeometry, normalGeometry, textureLoad, time, vec3, vec4 } from 'three/tsl'
import { Box3, type DataTexture, InstancedBufferAttribute, type Mesh, MeshStandardNodeMaterial, Vector3 } from 'three/webgpu'
import { computed, onBeforeUnmount, type Ref, watch } from 'vue'
import { useViewport } from '../../../../src/composables/useViewport'
import type { Clip, Layout } from './vat'

// shortcut: three's TSL typings reject valid node unions; node glue here is typed loosely
type N = any

export interface VatReport extends Layout { mode: 'vertex' | 'bone', clips: Clip[], textures: string[] }

/** R5: `count` instances of the baked mesh in one draw call, instance i playing clip i mod clips at a random phase. */
export function useVatView(canvas: Ref<HTMLCanvasElement | undefined>, report: Ref<VatReport | undefined>, url: (file: string) => string, count: number) {
  const vp = useViewport(canvas, computed(() => (report.value?.clips.length ? url('vat.glb') : '')))
  let textures: DataTexture[] = []
  let raf = 0
  const tick = () => {
    vp.invalidate()
    raf = requestAnimationFrame(tick)
  }
  tick()

  watch(vp.loaded, async (root) => {
    const r = report.value
    if (!root || !r) return
    textures.forEach(t => t.dispose())
    // half-float (filterable) preview textures, the loader default
    textures = await Promise.all(r.textures.map(f => new EXRLoader().loadAsync(url(f))))
    if (root !== vp.loaded.value) return
    const mesh = root.getObjectByProperty('isMesh', true) as Mesh
    // per instance: (start frame, frames, fps, phase)
    const clip = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) {
      const c = r.clips[i % r.clips.length]
      clip.set([c.start, c.frames, c.fps, Math.random() * c.frames], i * 4)
    }
    const k: N = instancedBufferAttribute(new InstancedBufferAttribute(clip, 4))
    const row: N = k.x.add(floor(mod(time.mul(k.z).add(k.w), k.y)))
    const size = new Box3().setFromObject(mesh).getSize(new Vector3())
    const side = Math.ceil(Math.sqrt(count))
    const gap = Math.max(size.x, size.z) * 1.5
    const at: N = float(instanceIndex)
    const offset: N = vec3(mod(at, side).sub((side - 1) / 2), 0, floor(at.div(side)).sub((side - 1) / 2)).mul(gap)
    const m = new MeshStandardNodeMaterial()
    m.positionNode = Fn(() => {
      if (r.mode === 'vertex') {
        const uv1: N = attribute('uv1', 'vec2')
        const texel = ivec2(int(uv1.x), int(row.mul(r.rows).add(uv1.y)))
        normalLocal.assign(textureLoad(textures[1], texel).xyz)
        return textureLoad(textures[0], texel).xyz.add(offset)
      }
      const j: N = attribute('skinIndex', 'uvec4')
      const w: N = attribute('skinWeight', 'vec4')
      const p = vec4(positionGeometry, 1)
      let pos: N = vec3(0)
      let nrm: N = vec3(0)
      for (const c of ['x', 'y', 'z', 'w']) {
        const b = [0, 1, 2].map(n => textureLoad(textures[0], ivec2(int(j[c]).mul(3).add(n), int(row))) as N)
        pos = pos.add(vec3(b[0].dot(p), b[1].dot(p), b[2].dot(p)).mul(w[c]))
        nrm = nrm.add(vec3(b[0].xyz.dot(normalGeometry), b[1].xyz.dot(normalGeometry), b[2].xyz.dot(normalGeometry)).mul(w[c]))
      }
      normalLocal.assign(nrm.normalize())
      return pos.add(offset)
    })()
    ;(mesh.material as MeshStandardNodeMaterial).dispose()
    mesh.material = m
    ;(mesh as Mesh & { count: number }).count = count // three draws `count` instances of a plain mesh: one draw call
    mesh.frustumCulled = false
    // pull the camera back to fit the whole grid around the instance it framed
    const c = new Box3().setFromObject(mesh).getCenter(new Vector3())
    vp.camera.position.sub(c).multiplyScalar(side * 0.6).add(c)
    vp.camera.far *= side
    vp.camera.updateProjectionMatrix()
  })

  onBeforeUnmount(() => {
    cancelAnimationFrame(raf)
    textures.forEach(t => t.dispose())
  })
  return vp
}
