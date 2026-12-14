export interface JsonSchema {
  type?: string | string[]
  description?: string
  default?: unknown
  minimum?: number
  maximum?: number
  enum?: unknown[]
  multipleOf?: number
  properties?: Record<string, JsonSchema>
}

export interface Field {
  key: string
  kind: 'integer' | 'number' | 'boolean' | 'string' | 'enum'
  description?: string
  min?: number
  max?: number
  step: number
  options?: unknown[]
  /** The schema default, shown as the recommended value. */
  default?: unknown
}

const baseType = (s: JsonSchema) => [s.type].flat().find(t => t !== 'null')

export function fields(schema: JsonSchema): Field[] {
  return Object.entries(schema.properties ?? {}).map(([key, s]) => ({
    key,
    kind: s.enum ? 'enum' : (baseType(s) as Field['kind']) ?? 'string',
    description: s.description,
    min: s.minimum,
    max: s.maximum,
    step: s.multipleOf ?? (baseType(s) === 'integer' ? 1 : 0.01),
    options: s.enum,
    default: s.default,
  }))
}

/** Snaps to the step grid (without float noise) and clamps into [min, max]. */
export function clampStep(v: number, { min = -Infinity, max = Infinity, step }: { min?: number, max?: number, step: number }) {
  const decimals = String(step).split('.')[1]?.length ?? 0
  return Math.min(max, Math.max(min, Number((Math.round(v / step) * step).toFixed(decimals))))
}

export function defaults(schema: JsonSchema): Record<string, unknown> {
  return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([k, s]) => [k, s.default]))
}
