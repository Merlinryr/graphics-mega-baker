import type { Accessor } from '@gltf-transform/core'
import { loadGltf } from '../../../../src/utils/gltfIo'
import type { WebModule } from '../../../../src/utils/webModules'
import { buildDag, type Dag, encode, LAYOUT, lod0Indices, STRIDE } from './cluster'

// shortcut: quantized/normalized positions are decoded to f32 in mesh space; the GLB keeps its original accessor
function floats(a: Accessor) {
  const out = new Float32Array(a.getCount() * 3)
  const e = [0, 0, 0]
  for (let i = 0; i < a.getCount(); i++) out.set(a.getElement(i, e), i * 3)
  return out
}

export default {
  info: {
    id: 'meshlets',
    inputs: ['glb', 'gltf', 'ply'],
    outputs: ['glb', 'bin', 'json'],
    options: {
      properties: {
        max_vertices: { description: 'Vertices per meshlet (mesh shader output limit).', type: 'integer', minimum: 3, maximum: 256, default: 64 },
        max_triangles: { description: 'Triangles per meshlet.', type: 'integer', minimum: 4, maximum: 512, multipleOf: 4, default: 124 },
        cone_weight: { description: 'Trades meshlet compactness for tighter normal cones (better backface culling).', type: 'number', minimum: 0, maximum: 1, multipleOf: 0.05, default: 0.25 },
        group: { description: 'Neighbouring clusters simplified together per DAG step (Nanite groups).', type: 'integer', minimum: 2, maximum: 32, default: 8 },
      },
    },
  },

  async run({ input, options: o, step, log }) {
    const { io, doc, fn } = await loadGltf(input)
    await doc.transform(fn.weld())
    const prims = doc.getRoot().listMeshes().flatMap((m, mesh) => m.listPrimitives().map((p, primitive) => ({ p, mesh, primitive, name: m.getName() }))).filter(x => x.p.getMode() === 4)
    if (!prims.length) throw new Error('no triangle mesh to cluster')
    const dags: Dag[] = []
    for (const [i, { p, name }] of prims.entries()) {
      const pos = p.getAttribute('POSITION')!
      const positions = pos.getArray() instanceof Float32Array && !pos.getNormalized() ? pos.getArray() as Float32Array : floats(pos)
      const indices = Uint32Array.from(p.getIndices()?.getArray() ?? Array.from({ length: pos.getCount() }, (_, k) => k))
      const d = await buildDag(positions, indices, { maxVertices: o.max_vertices, maxTriangles: o.max_triangles, coneWeight: o.cone_weight, group: o.group })
      const lod0 = lod0Indices(d)
      p.setIndices(doc.createAccessor().setType('SCALAR').setArray(pos.getCount() < 65536 ? Uint16Array.from(lod0) : lod0).setBuffer(doc.getRoot().listBuffers()[0]))
      dags.push(d)
      log(`${name || `mesh ${i}`}: ${lod0.length / 3} triangles → ${d.lod0} meshlets, ${d.clusters.length / STRIDE} clusters over ${d.levels} levels`)
      await step((i + 1) / (prims.length + 1))
    }
    await doc.transform(fn.prune({ propertyTypes: ['Accessor'] }))
    const { bin, entries } = encode(dags)
    const primitives = entries.map((e, i) => ({ mesh: prims[i].mesh, primitive: prims[i].primitive, name: prims[i].name, ...e }))
    const json = { layout: LAYOUT, bin: 'meshlets.bin', glb: 'meshlets.glb', options: o, primitives }
    const files = { 'meshlets.glb': await io.writeBinary(doc), 'meshlets.bin': bin, 'meshlets.json': new TextEncoder().encode(JSON.stringify(json, null, 2)) }
    return { data: { files: Object.keys(files), primitives }, files }
  },
} satisfies WebModule
