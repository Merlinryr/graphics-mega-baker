import { describe, expect, it } from 'vitest'
import { shIrradiance, skySh } from './sh'

const flat = (L: number) => ({ zenith: [L, L, L], horizon: [L, L, L], ground: [L, L, L], sunDir: [0, 1, 0], sun: [0, 0, 0] })

describe('sh', () => {
  it('a uniform sky of radiance L gives irradiance πL in every direction', () => {
    const c = skySh(flat(2), false)
    for (const n of [[0, 1, 0], [1, 0, 0], [0, 0, -1]]) expect(shIrradiance(c, n)[0]).toBeCloseTo(2 * Math.PI, 2)
  })

  it('an upper hemisphere of radiance L gives about πL facing up and less facing down', () => {
    const c = skySh(flat(1), true)
    const up = shIrradiance(c, [0, 1, 0])[0]
    expect(up).toBeGreaterThan(Math.PI * 0.95) // L2 ringing keeps it near, not exactly at, π
    expect(shIrradiance(c, [0, -1, 0])[0]).toBeLessThan(up * 0.2)
  })
})
