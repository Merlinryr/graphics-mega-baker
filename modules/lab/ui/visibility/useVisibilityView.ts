import { Box3, Box3Helper, Color, type Material, Mesh, MeshBasicMaterial, Vector3 } from 'three/webgpu'
import { computed, type Ref, ref, shallowRef, watch } from 'vue'
import tokens from '../../../../docs/design-rules/tokens.json'
import { useBaker } from '../../../../src/composables/useBaker'
import { useViewport } from '../../../../src/composables/useViewport'
import { cellAt, type Grid, visible } from './grid'

type Meta = Grid & { words: number, objects: { id: number, name: string }[] }
export type Hidden = 'ghost' | 'cull'

/** The baked scene, with what the chosen cell's PVS leaves out drawn as ghosts or culled, and the cell's box. */
export function useVisibilityView(canvas: Ref<HTMLCanvasElement | undefined>) {
  const { report, run, outUrl } = useBaker()
  const url = computed(() => report.value?.data.files ? `${outUrl('visibility.glb')}?r=${run.value}` : '')
  const { status, camera, scene, loaded, invalidate } = useViewport(canvas, url)
  const meta = shallowRef<Meta>()
  const bits = shallowRef<Uint32Array>()
  const cell = ref([0, 0, 0])
  const hidden = ref<Hidden>('ghost')

  watch(url, async (u) => {
    meta.value = bits.value = undefined
    if (!u) return
    const [m, b] = await Promise.all([fetch(`${outUrl('visibility.json')}?r=${run.value}`).then(r => r.json()), fetch(`${outUrl('pvs.bin')}?r=${run.value}`).then(r => r.arrayBuffer())])
    meta.value = m
    bits.value = new Uint32Array(b)
    cell.value = m.dims.map((v: number) => Math.floor(v / 2))
  }, { immediate: true })

  const index = computed(() => meta.value ? cell.value[0] + meta.value.dims[0] * (cell.value[1] + meta.value.dims[1] * cell.value[2]) : 0)
  const ghost = new MeshBasicMaterial({ color: new Color(tokens.colors.destructive), transparent: true, opacity: 0.12, depthWrite: false })
  const own = new WeakMap<Mesh, Material | Material[]>()
  const box = new Box3Helper(new Box3(), new Color(tokens.colors.primary))
  scene.add(box)
  const count = ref(0)

  watch([loaded, meta, bits, index, hidden], ([root, m, b, c, h]) => {
    box.visible = !!m
    if (!root || !m || !b) return
    let n = 0
    root.traverse((o) => {
      if (!(o instanceof Mesh)) return
      let p: typeof o.parent = o
      while (p && p.userData.visibility === undefined) p = p.parent
      const id = p?.userData.visibility as number | undefined
      if (!own.has(o)) own.set(o, o.material)
      const seen = id === undefined || !!visible(b, m.words, c, id)
      o.visible = seen || h === 'ghost'
      o.material = seen ? own.get(o)! : ghost
    })
    for (let i = 0; i < m.objects.length; i++) n += visible(b, m.words, c, i)
    count.value = n
    const lo = new Vector3(...m.min).add(new Vector3(...cell.value).multiplyScalar(m.size))
    box.box.set(lo, lo.clone().addScalar(m.size))
    invalidate()
  })

  // the camera's last snap landed outside the grid, where no set exists (a runtime draws everything there)
  const outside = ref(false)
  /** Moves the cell under the camera, unless the camera is outside the grid. */
  function fromCamera() {
    const m = meta.value
    if (!m) return
    const p = camera.position.toArray()
    outside.value = p.some((v, k) => v < m.min[k] || v >= m.min[k] + m.dims[k] * m.size)
    if (outside.value) return
    const c = cellAt(m, p)
    cell.value = [c % m.dims[0], Math.floor(c / m.dims[0]) % m.dims[1], Math.floor(c / (m.dims[0] * m.dims[1]))]
  }

  watch(cell, () => outside.value = false, { deep: true })
  return { status, meta, cell, hidden, count, outside, fromCamera }
}
