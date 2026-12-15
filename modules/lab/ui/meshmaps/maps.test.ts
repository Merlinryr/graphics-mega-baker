import { SphereGeometry, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { toTangent, vertexCurvature } from './maps'

it('gives 1/R on a sphere, with no seam at the UV split', () => {
  const g = new SphereGeometry(2, 48, 24)
  const k = vertexCurvature(g.attributes.position.array as Float32Array, g.attributes.normal.array as Float32Array, Uint32Array.from(g.index!.array))
  const mean = k.reduce((s, v) => s + v, 0) / k.length
  expect(mean).toBeCloseTo(0.5, 2)
  for (const v of k) expect(Math.abs(v - 0.5)).toBeLessThan(0.05)
})

it('encodes the low normal as flat blue and follows the MikkTSpace handedness', () => {
  const t = new Vector3(1, 0, 0)
  const n = new Vector3(0, 0, 1)
  expect(toTangent(n, t, 1, n)).toEqual([0.5, 0.5, 1])
  expect(toTangent(new Vector3(0, 1, 0), t, 1, n)[1]).toBeCloseTo(1) // B = N × T = +y → green up
  expect(toTangent(new Vector3(0, 1, 0), t, -1, n)[1]).toBeCloseTo(0) // mirrored UVs flip green
})
