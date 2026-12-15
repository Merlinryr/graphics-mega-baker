import { Document, WebIO } from '@gltf-transform/core'
import * as fn from '@gltf-transform/functions'
import { expect, it, vi } from 'vitest'
import { decode, knot, lod0Indices } from './cluster'

const io = new WebIO()
vi.mock('../../../../src/utils/gltfIo', () => ({
  loadGltf: async () => {
    const { positions, indices } = knot(128, 16)
    const doc = new Document()
    const buf = doc.createBuffer()
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buf))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(indices).setBuffer(buf))
    doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh('knot').addPrimitive(prim)))
    return { io, doc, fn }
  },
}))

it('writes the GLB in meshlet order and a sidecar that decodes to the same clusters', async () => {
  const { default: m } = await import('./bake')
  const out = await m.run({ input: 'knot.glb', options: { max_vertices: 64, max_triangles: 124, cone_weight: 0.25, group: 8 }, step: async () => {}, log: () => {}, preview: () => {} })
  for (const f of ['meshlets.glb', 'meshlets.bin', 'meshlets.json'] as const) expect(out.files[f]?.byteLength).toBeGreaterThan(0)
  const json = JSON.parse(new TextDecoder().decode(out.files['meshlets.json']))
  const [dag] = decode(json.primitives, out.files['meshlets.bin'].slice().buffer)
  expect(dag.lod0).toBeGreaterThan(0)
  const glb = await io.readBinary(out.files['meshlets.glb'])
  const prims = glb.getRoot().listMeshes()[0].listPrimitives()
  expect(prims).toHaveLength(1)
  expect(Array.from(prims[0].getIndices()!.getArray()!)).toEqual(Array.from(lod0Indices(dag)))
  expect(glb.getRoot().listAccessors()).toHaveLength(2) // the replaced index accessor is pruned
})
