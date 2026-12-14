export interface JsonSchema {
  type?: string | string[]
  description?: string
  default?: unknown
  minimum?: number
  maximum?: number
  enum?: unknown[]
  properties?: Record<string, JsonSchema>
}

export interface Field {
  key: string
  kind: 'integer' | 'number' | 'boolean' | 'string' | 'enum'
  description?: string
  min?: number
  max?: number
  options?: unknown[]
}

const baseType = (s: JsonSchema) => [s.type].flat().find(t => t !== 'null')

export function fields(schema: JsonSchema): Field[] {
  return Object.entries(schema.properties ?? {}).map(([key, s]) => ({
    key,
    kind: s.enum ? 'enum' : (baseType(s) as Field['kind']) ?? 'string',
    description: s.description,
    min: s.minimum,
    max: s.maximum,
    options: s.enum,
  }))
}

export function defaults(schema: JsonSchema): Record<string, unknown> {
  return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([k, s]) => [k, s.default]))
}
