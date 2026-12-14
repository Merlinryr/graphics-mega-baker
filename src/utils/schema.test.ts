import { describe, expect, it } from 'vitest'
import { clampStep, defaults, fields } from './schema'

const schema = {
  properties: {
    steps: { type: 'integer', default: 20, minimum: 1, maximum: 100, description: 'Steps' },
    fast: { type: ['boolean', 'null'], default: true },
    mode: { type: 'string', enum: ['a', 'b'], default: 'a' },
  },
}

describe('schema', () => {
  it('derives fields', () => {
    expect(fields(schema)).toEqual([
      { key: 'steps', kind: 'integer', description: 'Steps', min: 1, max: 100, step: 1, options: undefined, default: 20 },
      { key: 'fast', kind: 'boolean', description: undefined, min: undefined, max: undefined, step: 0.01, options: undefined, default: true },
      { key: 'mode', kind: 'enum', description: undefined, min: undefined, max: undefined, step: 0.01, options: ['a', 'b'], default: 'a' },
    ])
  })

  it('derives defaults', () => {
    expect(defaults(schema)).toEqual({ steps: 20, fast: true, mode: 'a' })
  })

  it('snaps and clamps numbers', () => {
    expect(clampStep(0.1 + 0.2, { step: 0.01 })).toBe(0.3)
    expect(clampStep(7.6, { min: 0, max: 4, step: 1 })).toBe(4)
    expect(clampStep(-3, { min: 0, step: 1 })).toBe(0)
  })

  it('handles empty schema', () => {
    expect(fields({})).toEqual([])
    expect(defaults({})).toEqual({})
  })
})
