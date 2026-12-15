import { describe, expect, it } from 'vitest'
import { frameStats } from './frames'

describe('frameStats', () => {
  it('reads refresh rate, p95 and missed vsyncs', () => {
    const dt = [...Array.from({ length: 95 }, () => 1000 / 120), ...Array.from({ length: 5 }, () => 25)]
    expect(frameStats(dt)).toEqual({ p95: 25, hz: 120, drops: 5 })
    expect(frameStats([0, 0])).toEqual({ p95: 0, hz: 0, drops: 0 })
  })
})
