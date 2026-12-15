import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import { AnimationClip, AnimationMixer, Bone, BufferAttribute, BufferGeometry, FloatType, LoopOnce, Mesh, NumberKeyframeTrack, Object3D, Quaternion, QuaternionKeyframeTrack, Skeleton, SkinnedMesh, Vector3, VectorKeyframeTrack } from 'three'
import { expect, it } from 'vitest'
import { bakeBones, bakeVertices, clipTable, exr, layout, meshes, restGeometry } from './vat'

// a 2-bone strip (with a morph target) and a rigid child; clip "bend" bends the strip, "slide" moves the child and morphs
function rig() {
  const root = new Object3D()
  const pos: number[] = []
  const idx: number[] = []
  const w: number[] = []
  for (let y = 0; y <= 10; y++) for (const x of [-0.1, 0.1]) {
    pos.push(x, y / 5, 0)
    idx.push(0, 1, 0, 0)
    w.push(1 - y / 10, y / 10, 0, 0)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setAttribute('normal', new BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3))
  g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(idx), 4))
  g.setAttribute('skinWeight', new BufferAttribute(new Float32Array(w), 4))
  g.morphAttributes.position = [new BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 0 ? 0.3 : 0)), 3)]
  g.morphTargetsRelative = true
  const b0 = new Bone()
  const b1 = new Bone()
  b0.name = 'b0'
  b1.name = 'b1'
  b1.position.y = 1
  b0.add(b1)
  const strip = new SkinnedMesh(g)
  strip.name = 'strip'
  strip.add(b0)
  root.add(strip)
  root.updateMatrixWorld(true)
  strip.bind(new Skeleton([b0, b1]))
  const box = new Mesh(new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3)))
  box.geometry.computeVertexNormals()
  box.name = 'box'
  box.position.set(1, 0, 0)
  strip.add(box)
  const q = (a: number) => new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), a).toArray()
  const clips = [
    new AnimationClip('bend', 1, [new QuaternionKeyframeTrack('b1.quaternion', [0, 1], [...q(0), ...q(1.2)])]),
    new AnimationClip('slide', 0.5, [new VectorKeyframeTrack('box.position', [0, 0.5], [1, 0, 0, 2, 1, 0]), new NumberKeyframeTrack('strip.morphTargetInfluences[0]', [0, 0.5], [0, 1])]),
  ]
  return { root, clips }
}

// the source: each frame from a fresh mixer, independent of the baker's single mixer
function source(root: Object3D, clip: AnimationClip, t: number) {
  const mixer = new AnimationMixer(root)
  const a = mixer.clipAction(clip).setLoop(LoopOnce, 1)
  a.clampWhenFinished = true // the pose at t = duration is the clip's last key, not a wrap to its first
  a.play()
  mixer.setTime(t)
  root.updateMatrixWorld(true)
  const out = meshes(root).flatMap(m => Array.from({ length: m.geometry.attributes.position.count }, (_, i) => m.getVertexPosition(i, new Vector3()).applyMatrix4(m.matrixWorld)))
  mixer.stopAllAction()
  return out
}

const decode = (bytes: Uint8Array) => new EXRLoader().setDataType(FloatType).parse(bytes.buffer as ArrayBuffer).data as Float32Array

it('per-vertex playback from the half EXR matches the source animation (M11 V1)', async () => {
  const { root, clips } = rig()
  const table = clipTable(clips, 5)
  const verts = 22 + 3
  const l = layout(verts, table.at(-1)!.start + table.at(-1)!.frames, 20)
  expect(l).toMatchObject({ width: 13, rows: 2, fits: true }) // 25 texels wrap over 2 rows of 13
  const geo = restGeometry(root, 'vertex', l)
  const tex = decode(await exr(bakeVertices(root, clips, table, l).position, l, true))
  const lookup = geo.flatMap(g => Array.from({ length: g.attributes.uv1.count }, (_, i) => [g.attributes.uv1.getX(i), g.attributes.uv1.getY(i)]))
  let max = 0
  for (const [c, clip] of table.entries()) {
    for (let f = 0; f < clip.frames; f++) {
      for (const [v, p] of source(root, clips[c], Math.min(f / clip.fps, clip.duration)).entries()) {
        const [col, off] = lookup[v]
        const t = (((clip.start + f) * l.rows + off) * l.width + col) * 4
        max = Math.max(max, p.distanceTo(new Vector3(tex[t], tex[t + 1], tex[t + 2])))
      }
    }
  }
  expect(max, `max ${max}`).toBeLessThan(2e-3) // half floats over a 2-unit rig
  expect(layout(verts, 11, 20).fits).toBe(false) // V2: refused before sampling
})

it('per-bone playback on bind-space geometry matches the source skinning (M11 R2)', async () => {
  const { root, clips } = rig()
  clips[1].tracks.pop() // morphs can't be bone-baked
  const table = clipTable(clips, 30)
  const l = layout(2 * 3, table.at(-1)!.start + table.at(-1)!.frames, 64)
  const [g] = restGeometry(root, 'bone')
  const tex = decode(await exr(bakeBones(root, clips, table, l), l, false))
  const { position: p, skinIndex: j, skinWeight: w } = g.attributes
  let max = 0
  for (const [c, clip] of table.entries()) {
    for (let f = 0; f < clip.frames; f += 5) {
      const want = source(root, clips[c], Math.min(f / clip.fps, clip.duration))
      for (let i = 0; i < p.count; i++) {
        const got = new Vector3()
        for (let k = 0; k < 4; k++) {
          const r = (n: number) => tex.subarray(((clip.start + f) * l.width + j.getComponent(i, k) * 3 + n) * 4)
          const dot = (n: number) => r(n)[0] * p.getX(i) + r(n)[1] * p.getY(i) + r(n)[2] * p.getZ(i) + r(n)[3]
          got.add(new Vector3(dot(0), dot(1), dot(2)).multiplyScalar(w.getComponent(i, k)))
        }
        max = Math.max(max, got.distanceTo(want[i]))
      }
    }
  }
  expect(max, `max ${max}`).toBeLessThan(1e-4)
})

it('paints pivots and hierarchy depth into uv2/uv3 (M11 R4)', () => {
  const { root } = rig()
  const [strip, box] = restGeometry(root, 'vertex')
  expect([strip.attributes.uv3.getY(0), box.attributes.uv3.getY(0)]).toEqual([0, 1])
  expect([box.attributes.uv2.getX(0), box.attributes.uv2.getY(0), box.attributes.uv3.getX(0)]).toEqual([1, 0, 0])
})
