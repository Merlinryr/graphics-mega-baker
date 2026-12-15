import { Document } from '@gltf-transform/core'
import { expect, it } from 'vitest'
import { lodChain, triangles } from './chain'

// a 64×64 grid with a bump: smooth enough that every level can reach its target
function grid(n = 64) {
  const doc = new Document()
  const pos: number[] = []
  const idx: number[] = []
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) pos.push(x / n, Math.sin((x / n) * 3) * Math.cos((y / n) * 3) * 0.2, y / n)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x
      idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2)
    }
  }
  const buf = doc.createBuffer()
  const prim = doc.createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buf))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(idx)).setBuffer(buf))
  const scene = doc.createScene()
  doc.getRoot().setDefaultScene(scene)
  scene.addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)))
  return doc
}

it('hits each target triangle count within 5% (M7 V1), with growing error and switch distance', async () => {
  const { docs, levels } = await lodChain(grid(), { levels: 3, ratio: 0.5, error: 1, lockBorder: true, pixels: 1 })
  expect(docs).toHaveLength(4)
  expect(triangles(docs[0])).toBe(64 * 64 * 2)
  for (const l of levels) expect(l.hit, `lod${l.level}: ${l.triangles} vs ${l.target}`).toBe(true)
  for (let i = 1; i < levels.length; i++) {
    expect(levels[i].error).toBeGreaterThanOrEqual(levels[i - 1].error)
    expect(levels[i].distance).toBeGreaterThanOrEqual(levels[i - 1].distance)
  }
})
