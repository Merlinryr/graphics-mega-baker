// Cluster DAG viewer: draws the cut a runtime would pick for the error threshold, coloured per meshlet or per DAG level,
// and with a frozen cull camera shows from outside which clusters the frustum and normal-cone tests reject.
import { useRafFn } from '@vueuse/core'
import { Box3, BufferAttribute, BufferGeometry, CameraHelper, Color, Frustum, Group, Matrix4, Mesh, MeshBasicNodeMaterial, MeshLambertNodeMaterial, Sphere, Vector3 } from 'three/webgpu'
import { onScopeDispose, reactive, type Ref, ref, shallowRef, watch } from 'vue'
import { useViewport } from '../../../../src/composables/useViewport'
import { buildDag, C, coneCulled, type Dag, decode, type Entry, inCut, knot, lod0Indices, STRIDE } from './cluster'

export type ViewStatus = 'idle' | 'loading' | 'ready' | 'error'
export type ColorMode = 'meshlet' | 'level'
/** live: the view camera culls; frozen: a detached copy culls and the culled clusters show in red. */
export type CullCamera = 'live' | 'frozen'
export type Source = { bin: string, entries: Entry[] } | 'example' | undefined

interface Part { d: Dag, color: BufferAttribute, shown: BufferAttribute, culled: BufferAttribute, meshes: Mesh[] }

export function useMeshletView(canvas: Ref<HTMLCanvasElement | undefined>, source: Ref<Source>) {
  const s = reactive({ color: 'meshlet' as ColorMode, cull: 'live' as CullCamera, pixels: 1 })
  const status = ref<ViewStatus>('loading')
  const error = ref('')
  const stats = ref({ clusters: 0, triangles: 0, frustum: 0, cone: 0, source: 0, dag: 0, levels: 0 })
  const { scene, camera, invalidate } = useViewport(canvas, ref(''))
  const root = new Group() // normalised to a unit sphere at the origin, where useViewport's camera looks
  const frozen = camera.clone()
  const helper = new CameraHelper(frozen)
  const lit = new MeshLambertNodeMaterial({ vertexColors: true }) // no normal attribute: flat face normals
  const ghost = new MeshBasicNodeMaterial({ color: 0xFF3355, transparent: true, opacity: 0.35, depthWrite: false })
  scene.add(root, helper)
  const parts = shallowRef<Part[]>([])

  function part(d: Dag): Part {
    const n = d.vertices.length
    const pos = new Float32Array(n * 3) // one vertex per meshlet vertex, so each cluster gets its own colour
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = d.positions[d.vertices[i] * 3 + k]
    const position = new BufferAttribute(pos, 3)
    const color = new BufferAttribute(new Float32Array(n * 3), 3)
    const [shown, culled] = [0, 1].map(() => new BufferAttribute(new Uint32Array(d.triangles.length), 1))
    const meshes = [shown, culled].map((index, i) => {
      const g = new BufferGeometry().setAttribute('position', position).setAttribute('color', color).setIndex(index)
      g.computeBoundingSphere()
      const m = new Mesh(g, i ? ghost : lit)
      m.frustumCulled = false
      return m
    })
    return { d, color, shown, culled, meshes }
  }

  const tint = new Color()
  function paint() {
    for (const { d, color } of parts.value) {
      const a = color.array as Float32Array
      for (let c = 0; c < d.clusters.length / STRIDE; c++) {
        const level = d.ints[c * STRIDE + C.level]
        tint.setHSL(s.color === 'meshlet' ? (c * 0.618034) % 1 : (level / d.levels) * 0.8, 0.65, s.color === 'meshlet' ? 0.45 + (c % 3) * 0.1 : 0.55)
        for (let v = d.ints[c * STRIDE]; v < d.ints[c * STRIDE] + d.ints[c * STRIDE + 1]; v++) tint.toArray(a, v * 3)
      }
      color.needsUpdate = true
    }
    key = ''
  }

  const buildKnot = () => { const k = knot(); return buildDag(k.positions, k.indices, { maxVertices: 64, maxTriangles: 124, coneWeight: 0.25, group: 8 }) }

  async function load(src: Source) {
    for (const p of parts.value) p.meshes.forEach(x => (root.remove(x), x.geometry.dispose()))
    parts.value = []
    if (!src) return (status.value = 'idle')
    status.value = 'loading'
    try {
      const dags = src === 'example'
        ? [await buildKnot()]
        : decode(src.entries, await (await fetch(src.bin)).arrayBuffer())
      parts.value = dags.map(part)
      for (const p of parts.value) root.add(...p.meshes)
      const box = new Box3()
      for (const p of parts.value) box.union(p.meshes[0].geometry.boundingSphere!.getBoundingBox(new Box3()))
      const sphere = box.getBoundingSphere(new Sphere())
      root.scale.setScalar(1 / sphere.radius)
      root.position.copy(sphere.center).multiplyScalar(-1 / sphere.radius)
      stats.value.source = dags.reduce((n, d) => n + lod0Indices(d).length / 3, 0)
      stats.value.dag = dags.reduce((n, d) => n + d.triangles.length / 3, 0)
      stats.value.levels = Math.max(...dags.map(d => d.levels))
      paint()
      status.value = 'ready'
    }
    catch (e) {
      error.value = String(e)
      status.value = 'error'
    }
  }

  const eye = new Vector3()
  const mvp = new Matrix4()
  const frustum = new Frustum()
  const sphere = new Sphere()
  let key = ''
  function update() {
    const el = canvas.value
    if (status.value !== 'ready' || !el?.clientHeight) return
    const cam = s.cull === 'frozen' ? frozen : camera
    cam.updateMatrixWorld()
    const k = el.clientHeight / 2 / Math.tan((cam.fov * Math.PI) / 360)
    const next = `${cam.matrixWorld.elements}|${cam.projectionMatrix.elements}|${k}|${s.pixels}|${s.cull}`
    if (next === key) return
    key = next
    root.updateMatrixWorld()
    root.worldToLocal(eye.setFromMatrixPosition(cam.matrixWorld))
    frustum.setFromProjectionMatrix(mvp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).multiply(root.matrixWorld))
    const st = { clusters: 0, triangles: 0, frustum: 0, cone: 0 }
    const e = [eye.x, eye.y, eye.z]
    for (const { d, shown, culled, meshes } of parts.value) {
      const out = [shown.array, culled.array] as Uint32Array[]
      const at = [0, 0]
      for (let c = 0; c < d.clusters.length / STRIDE; c++) {
        if (!inCut(d, c, e, k, s.pixels)) continue
        const r = c * STRIDE
        const [vo, to, tc] = [d.ints[r], d.ints[r + 2], d.ints[r + 3]]
        st.clusters++
        st.triangles += tc
        sphere.center.set(d.clusters[r + C.center], d.clusters[r + C.center + 1], d.clusters[r + C.center + 2])
        sphere.radius = d.clusters[r + C.radius]
        const reject = !frustum.intersectsSphere(sphere) ? ++st.frustum : coneCulled(d, c, e) ? ++st.cone : 0
        const w = reject ? 1 : 0
        for (let q = 0; q < tc * 3; q++) out[w][at[w]++] = vo + d.triangles[to + q]
      }
      for (const [i, index] of [shown, culled].entries()) {
        index.clearUpdateRanges()
        index.addUpdateRange(0, at[i])
        index.needsUpdate = true
        meshes[i].geometry.setDrawRange(0, at[i])
      }
      meshes[1].visible = s.cull === 'frozen'
    }
    Object.assign(stats.value, st)
    invalidate()
  }

  watch(() => s.cull, (c) => {
    if (c === 'frozen') {
      frozen.copy(camera)
      frozen.updateMatrixWorld()
      frozen.far = camera.position.length() + 1.5 // the frustum outline ends just past the unit-sphere model
      frozen.updateProjectionMatrix()
      helper.update()
    }
    helper.visible = c === 'frozen'
    invalidate()
  }, { immediate: true })
  watch(() => s.color, paint)
  watch(source, load, { immediate: true, deep: true })
  useRafFn(update)
  onScopeDispose(() => {
    for (const p of parts.value) p.meshes.forEach(x => x.geometry.dispose())
    lit.dispose()
    ghost.dispose()
    helper.dispose()
  })
  return { s, status, error, stats }
}
