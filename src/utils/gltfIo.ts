import type { Node } from '@gltf-transform/core'
import { convertFileSrc } from '@tauri-apps/api/core'
import { parsePly } from './ply'

// shortcut: lightbaker/bake.ts still has its own `load` (it was being edited in parallel); switch it to this one
/** Reads a .glb, a self-contained .gltf or a .ply from disk into a glTF-Transform document, with every extension and meshopt. */
export async function loadGltf(input: string) {
  const [core, ext, fn, meshopt] = await Promise.all([import('@gltf-transform/core'), import('@gltf-transform/extensions'), import('@gltf-transform/functions'), import('meshoptimizer')])
  await Promise.all([meshopt.MeshoptDecoder.ready, meshopt.MeshoptEncoder.ready])
  const io = new core.WebIO().registerExtensions(ext.ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': meshopt.MeshoptDecoder, 'meshopt.encoder': meshopt.MeshoptEncoder })
  const bytes = new Uint8Array(await (await fetch(convertFileSrc(input))).arrayBuffer())
  const doc = /\.ply$/i.test(input)
    ? plyDocument(new core.Document(), bytes)
    : new TextDecoder().decode(bytes.subarray(0, 4)) === 'glTF'
    ? await io.readBinary(bytes)
    : await io.readJSON({ json: JSON.parse(new TextDecoder().decode(bytes)), resources: {} }) // shortcut: .gltf with external buffers fails; bake the .glb
  return { io, doc, fn }
}

/** Every node of the default scene (or the first one), depth-first. */
export function sceneNodes(doc: import('@gltf-transform/core').Document) {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]
  const walk = (n: Node): Node[] => [n, ...n.listChildren().flatMap(walk)]
  return scene?.listChildren().flatMap(walk) ?? []
}

/** One mesh node holding the PLY's triangles; vertex order is kept, so per-vertex bakes map back 1:1. */
function plyDocument(doc: import('@gltf-transform/core').Document, bytes: Uint8Array) {
  const m = parsePly(bytes)
  const buf = doc.createBuffer()
  const acc = (type: 'VEC2' | 'VEC3' | 'SCALAR', a: Float32Array | Uint32Array) => doc.createAccessor().setType(type).setArray(a).setBuffer(buf)
  const prim = doc.createPrimitive().setAttribute('POSITION', acc('VEC3', m.positions)).setIndices(acc('SCALAR', m.indices))
  if (m.normals) prim.setAttribute('NORMAL', acc('VEC3', m.normals))
  if (m.uvs) prim.setAttribute('TEXCOORD_0', acc('VEC2', m.uvs))
  const scene = doc.createScene()
  doc.getRoot().setDefaultScene(scene)
  scene.addChild(doc.createNode('ply').setMesh(doc.createMesh('ply').addPrimitive(prim)))
  return doc
}
