import { convertFileSrc } from '@tauri-apps/api/core'
import type { WebModule } from '../../../../src/utils/webModules'
import { addView, atlas, type Atlas, check, halfRes, type Layout, nearestFillGpu, png, views, writeGlb } from './octim'
import { loadScene, viewRenderer } from './render'

// octim-baker's bake_steps: the Blender add-on's options and defaults, with the views rendered in-app instead of by Cycles
export default {
  info: {
    id: 'impostor',
    inputs: ['glb', 'gltf', 'ply'],
    outputs: ['glb', 'json'],
    options: {
      properties: {
        grid: { description: 'Views per side: the atlas holds grid × grid pictures.', type: 'integer', minimum: 2, maximum: 32, default: 8 },
        cell: { description: 'Pixels per view.', type: 'integer', enum: [64, 128, 256, 512, 1024], default: 256 },
        layout: { description: 'hemi: views from above the horizon only (trees, props on the ground). full: views from every direction (floating or flying objects).', type: 'string', enum: ['hemi', 'full'], default: 'hemi' },
        samples: { description: 'Samples per view (stratified sub-texel jitter): anti-aliased coverage and colour.', type: 'integer', enum: [1, 4, 9, 16, 64], default: 16 },
        alpha_cutoff: { description: 'Coverage the runtime keeps; above 0.3, the strip threshold.', type: 'number', minimum: 0.31, maximum: 1, multipleOf: 0.01, default: 0.5 },
        half: { description: 'Also write impostor_half.glb: views at half resolution, a quarter of the memory and download (phones).', type: 'boolean', default: false },
      },
    },
  },

  async run({ input, options: o, step, log }) {
    const [grid, cell, layout, samples] = [o.grid as number, o.cell as number, o.layout as Layout, o.samples as number]
    if (grid * cell > 8192) throw new Error(`the atlas would be ${grid * cell}² px, past what WebGPU loads (8192): lower grid or cell`)
    if (o.half && cell % 16) throw new Error(`a half-resolution file needs a cell size that is a multiple of 16, got ${cell}`)
    const { scene, center, radius, triangles } = await loadScene(convertFileSrc(input))
    const a = atlas({ grid, cell, layout, radius, center, cutoff: o.alpha_cutoff })
    const r = await viewRenderer(cell)
    const t0 = performance.now()
    try {
      const vs = views(grid, layout, radius, center)
      for (const [k, v] of vs.entries()) {
        const p = await r.render(scene, v, radius, center, samples)
        await addView(a, v.i, v.j, p.color, p.alpha, p.normal, p.distance, true, nearestFillGpu)
        await step((k + 1) / (vs.length + 1))
      }
    }
    finally {
      r.dispose()
    }
    const ms = performance.now() - t0
    const files: Record<string, Uint8Array> = {}
    const reports: Record<string, ReturnType<typeof check>> = {}
    for (const [suffix, at] of [['', a], ...(o.half ? [['_half', halfRes(a)]] : [])] as [string, Atlas][]) {
      const glb = writeGlb(at, [await png(at.albedo), await png(at.normalDepth)])
      const report = check(glb)
      if (!report.ok) throw new Error(`impostor${suffix}.glb fails the octim spec check: ${report.errors.join('; ')}`)
      files[`impostor${suffix}.glb`] = glb
      reports[suffix || 'full'] = report
    }
    log(`${grid * grid} views of ${cell}² × ${samples} samples in ${(ms / 1000).toFixed(1)} s`)
    const data = { grid, cell, layout, samples, radius, center, triangles, render_ms: Math.round(ms), files: Object.keys(files), check: reports }
    files['impostor.json'] = new TextEncoder().encode(JSON.stringify(data, null, 2))
    return { data, files }
  },
} satisfies WebModule
