import type { JsonSchema } from './schema'

export type Codec = 'meshopt' | 'draco'

const bits = (d: number, description: string): JsonSchema => ({ type: 'integer', minimum: 1, maximum: 16, default: d, description })
const quantize = {
  quantizePosition: bits(14, 'Position bits. Lower is smaller but snaps vertices.'),
  quantizeNormal: bits(10, 'Normal bits.'),
  quantizeTexcoord: bits(12, 'UV bits. Too low shows texture swimming.'),
  quantizeColor: bits(8, 'Vertex color bits.'),
}

/** Option schemas per codec; keys are glTF-Transform's own option names, defaults are its defaults. */
export const CODECS: Record<Codec, JsonSchema> = {
  meshopt: { properties: {
    level: { enum: ['medium', 'high'], default: 'high', description: 'high also applies lossy filters (octahedral normals, quaternions).' },
    ...quantize,
  } },
  draco: { properties: {
    method: { enum: ['edgebreaker', 'sequential'], default: 'edgebreaker', description: 'edgebreaker is smaller; sequential keeps vertex order.' },
    encodeSpeed: { type: 'integer', minimum: 0, maximum: 10, default: 5, description: '0 is slowest and smallest.' },
    decodeSpeed: { type: 'integer', minimum: 0, maximum: 10, default: 5, description: '0 is slowest to decode and smallest.' },
    ...quantize,
  } },
}
