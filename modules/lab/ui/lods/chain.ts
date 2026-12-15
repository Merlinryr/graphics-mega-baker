import { type Document, getBounds } from '@gltf-transform/core'
import { cloneDocument, simplify, weld } from '@gltf-transform/functions'
import { MeshoptSimplifier } from 'meshoptimizer'

/** Vertical field of view and screen height the switch distances assume. */
export const VIEW = { fov: 60, height: 1080 }

export interface Level { level: number, target: number, triangles: number, error: number, distance: number, coverage: number, hit: boolean }

export const triangles = (doc: Document) => doc.getRoot().listMeshes().flatMap(m => m.listPrimitives())
  .reduce((s, p) => s + (p.getMode() === 4 ? (p.getIndices() ?? p.getAttribute('POSITION')!).getCount() / 3 : 0), 0)

/**
 * LOD i keeps ratio^i of the base triangles, simplified from the base so errors never stack.
 * meshoptimizer keeps UV and normal seams (split vertices) and, with `lockBorder`, open borders.
 * A level switches in where its error covers `pixels` on screen; `coverage` is the MSFT_screencoverage value there.
 */
export async function lodChain(base: Document, o: { levels: number, ratio: number, error: number, lockBorder: boolean, pixels: number }) {
  await MeshoptSimplifier.ready
  await base.transform(weld())
  const total = triangles(base)
  const { min, max } = getBounds(base.getRoot().getDefaultScene() ?? base.getRoot().listScenes()[0])
  const radius = Math.hypot(...max.map((x, k) => x - min[k])) / 2
  const tan = Math.tan((VIEW.fov * Math.PI) / 360)
  const docs = [base]
  const levels: Level[] = [{ level: 0, target: total, triangles: total, error: 0, distance: 0, coverage: 1, hit: true }]
  for (let i = 1; i <= o.levels; i++) {
    const doc = cloneDocument(base)
    let error = 0
    // meshopt's error is relative to each primitive's extent; × getScale gives mesh units
    // shortcut: node scale is ignored, so scaled instances get distances in mesh units
    const simplifier = {
      ...MeshoptSimplifier,
      simplify: (...a: Parameters<typeof MeshoptSimplifier.simplify>) => {
        const r = MeshoptSimplifier.simplify(...a)
        error = Math.max(error, r[1] * MeshoptSimplifier.getScale(a[1], a[2]))
        return r
      },
    }
    await doc.transform(simplify({ simplifier, ratio: o.ratio ** i, error: o.error, lockBorder: o.lockBorder }))
    const target = Math.floor(total * o.ratio ** i)
    const tris = triangles(doc)
    const distance = (error * VIEW.height) / (2 * tan * o.pixels)
    docs.push(doc)
    levels.push({ level: i, target, triangles: tris, error, distance, coverage: distance ? radius / (distance * tan) : 1, hit: Math.abs(tris - target) <= target * 0.05 })
  }
  return { docs, levels, radius }
}
