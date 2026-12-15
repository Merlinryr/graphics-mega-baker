import { loadGltf } from '../../../../src/utils/gltfIo'
import type { WebModule } from '../../../../src/utils/webModules'
import { lodChain, VIEW } from './chain'

export default {
  info: {
    id: 'lods',
    inputs: ['glb', 'gltf', 'ply'],
    outputs: ['glb', 'json'],
    options: {
      properties: {
        levels: { description: 'LODs after the base.', type: 'integer', minimum: 1, maximum: 6, default: 3 },
        ratio: { description: 'Triangles each level keeps from the previous one.', type: 'number', minimum: 0.05, maximum: 0.95, multipleOf: 0.05, default: 0.5 },
        max_error: { description: 'Error cap, relative to the mesh extent. A level stops early (misses its target) rather than pass it.', type: 'number', minimum: 0.001, maximum: 1, multipleOf: 0.001, default: 0.05 },
        lock_border: { description: 'Keep open borders in place, so tiles and split meshes stay watertight.', type: 'boolean', default: false },
        pixels: { description: 'Switch to a level once its error is at most this many pixels (1080p, 60° fov).', type: 'number', minimum: 0.25, maximum: 16, multipleOf: 0.25, default: 1 },
      },
    },
  },

  async run({ input, options: o, step, log }) {
    const { io, doc } = await loadGltf(input)
    await step(0.1)
    const { docs, levels, radius } = await lodChain(doc, { levels: o.levels, ratio: o.ratio, error: o.max_error, lockBorder: o.lock_border, pixels: o.pixels })
    const files: Record<string, Uint8Array> = {}
    for (const [i, d] of docs.entries()) {
      files[`lod${i}.glb`] = await io.writeBinary(d)
      await step(0.5 + (0.5 * i) / docs.length)
    }
    for (const l of levels.filter(l => !l.hit)) log(`lod${l.level}: ${l.triangles} triangles for a target of ${l.target}; raise max_error to get closer`)
    const manifest = {
      view: VIEW, radius,
      levels: levels.map(l => ({ file: `lod${l.level}.glb`, ...l })),
      // MSFT_lod node extras: level i shows while the bounding sphere covers at least this fraction of the screen height
      MSFT_screencoverage: [...levels.slice(1).map(l => l.coverage), 0],
    }
    files['lods.json'] = new TextEncoder().encode(JSON.stringify(manifest, null, 2))
    return { data: { levels: manifest.levels, radius }, files }
  },
} satisfies WebModule
