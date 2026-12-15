import type { Document, Node } from '@gltf-transform/core'
import { cloneDocument, prune, simplify, weld } from '@gltf-transform/functions'
import { MeshoptSimplifier } from 'meshoptimizer'
import { sceneNodes } from '../../../../src/utils/gltfIo'
import { triangles } from '../lods/chain'

/**
 * Occluder proxies: the objects at least `minSize` of the scene's size, positions only, simplified to `ratio`.
 * For a runtime software occlusion pass, never for the PVS itself: a simplified mesh can bulge past its source and hide
 * what the source does not (the PVS traces the full scene).
 * shortcut: meshopt does not keep the proxy inside its source; conservative (inner) proxies need a shrink step
 */
export async function occluders(src: Document, keep: Set<Node>, ratio: number) {
  await MeshoptSimplifier.ready
  const doc = cloneDocument(src)
  // cloneDocument keeps node order, so scene-walk positions map clone ↔ source
  const nodes = sceneNodes(src)
  sceneNodes(doc).forEach((n, i) => !keep.has(nodes[i]) && n.setMesh(null))
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      p.setMaterial(null)
      for (const s of p.listSemantics()) if (s !== 'POSITION') p.setAttribute(s, null)
      for (const t of p.listTargets()) p.removeTarget(t)
    }
  }
  await doc.transform(prune(), weld(), simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.02 }), prune())
  return { doc, triangles: triangles(doc) }
}
