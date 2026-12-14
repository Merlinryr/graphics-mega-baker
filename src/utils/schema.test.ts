import { describe, expect, it } from 'vitest'
import { defaults, fields } from './schema'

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
      { key: 'steps', kind: 'integer', description: 'Steps', min: 1, max: 100, options: undefined },
      { key: 'fast', kind: 'boolean', description: undefined, min: undefined, max: undefined, options: undefined },
      { key: 'mode', kind: 'enum', description: undefined, min: undefined, max: undefined, options: ['a', 'b'] },
    ])
  })

  it('derives defaults', () => {
    expect(defaults(schema)).toEqual({ steps: 20, fast: true, mode: 'a' })
  })

  it('handles empty schema', () => {
    expect(fields({})).toEqual([])
    expect(defaults({})).toEqual({})
  })
})
