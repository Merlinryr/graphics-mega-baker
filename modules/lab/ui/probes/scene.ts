import type { Document } from '@gltf-transform/core'
import { Matrix4, Vector3 } from 'three'
import { sceneNodes } from '../../../../src/utils/gltfIo'

/** World triangles of every mesh instance (9 f32 each) and their albedo (4 f32: baseColorFactor rgb × `scale`, at most 0.95). */
export function gather(doc: Document, scale = 1) {
  const items = sceneNodes(doc).flatMap(node => (node.getMesh()?.listPrimitives() ?? []).filter(p => p.getMode() === 4).map(prim => ({ node, prim }))) // triangles only
  const count = (p: typeof items[number]['prim']) => p.getIndices()?.getCount() ?? p.getAttribute('POSITION')!.getCount()
  const n = items.reduce((s, { prim }) => s + Math.floor(count(prim) / 3), 0)
  const tris = new Float32Array(n * 9)
  const albedo = new Float32Array(n * 4)
  const v = new Vector3()
  const m = new Matrix4()
  let t = 0
  for (const { node, prim } of items) {
    m.fromArray(node.getWorldMatrix())
    const pos = prim.getAttribute('POSITION')!
    const idx = prim.getIndices()
    const el = [0, 0, 0]
    // shortcut: base colour factor only, textures are not averaged; read the albedo map when scenes need it
    const c = (prim.getMaterial()?.getBaseColorFactor() ?? [1, 1, 1, 1]).map(x => Math.min(0.95, x * scale))
    for (let i = 0; i < Math.floor(count(prim) / 3) * 3; i++) {
      v.fromArray(pos.getElement(idx ? idx.getScalar(i) : i, el)).applyMatrix4(m).toArray(tris, t * 9 + (i % 3) * 3)
      if (i % 3 === 2) { albedo.set(c, t * 4); albedo[t * 4 + 3] = 1; t++ }
    }
  }
  return { tris, albedo }
}

/** An outward-facing box: 24 vertices with flat normals, 36 indices. */
function box(lo: number[], hi: number[]) {
  const pos: number[] = []
  const nor: number[] = []
  const idx: number[] = []
  for (let a = 0; a < 3; a++) {
    for (const s of [-1, 1]) {
      const [b, c] = [(a + 1) % 3, (a + 2) % 3]
      const at = pos.length / 3
      for (const [u, w] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const p = [0, 0, 0]
        p[a] = s > 0 ? hi[a] : lo[a]
        p[b] = u ? hi[b] : lo[b]
        p[c] = w ? hi[c] : lo[c]
        pos.push(...p)
        nor.push(a === 0 ? s : 0, a === 1 ? s : 0, a === 2 ? s : 0)
      }
      idx.push(...(s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map(i => at + i))
    }
  }
  return { pos, nor, idx }
}

/**
 * The Screen's example before any bake: an open room (red and green walls, a roof over the back half) split by a 4 cm wall,
 * the thin-wall leak case, plus a block; the sun comes in at the open front.
 */
export async function demoDocument() {
  const { Document } = await import('@gltf-transform/core')
  const doc = new Document()
  const buf = doc.createBuffer()
  const scene = doc.createScene()
  doc.getRoot().setDefaultScene(scene)
  const parts: [string, number[], number[], number[]][] = [
    ['floor', [-3, -0.1, -3], [3, 0, 3], [0.7, 0.7, 0.7]],
    ['back', [-3, 0, -3.1], [3, 3, -3], [0.8, 0.8, 0.8]],
    ['left', [-3.1, 0, -3], [-3, 3, 3], [0.8, 0.12, 0.1]],
    ['right', [3, 0, -3], [3.1, 3, 3], [0.12, 0.7, 0.15]],
    ['roof', [-3.1, 3, -3.1], [3.1, 3.1, 0], [0.8, 0.8, 0.8]],
    ['thin wall', [-0.02, 0, -3], [0.02, 2.4, -0.5], [0.8, 0.8, 0.8]],
    ['block', [1, 0, -2], [2, 1.2, -1], [0.85, 0.7, 0.2]],
  ]
  for (const [name, lo, hi, color] of parts) {
    const b = box(lo, hi)
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(b.pos)).setBuffer(buf))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(b.nor)).setBuffer(buf))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(b.idx)).setBuffer(buf))
      .setMaterial(doc.createMaterial(name).setBaseColorFactor([color[0], color[1], color[2], 1]).setRoughnessFactor(1).setMetallicFactor(0))
    scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)))
  }
  return doc
}
