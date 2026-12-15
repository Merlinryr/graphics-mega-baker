import { convertFileSrc } from '@tauri-apps/api/core'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Mesh, MeshStandardMaterial } from 'three'
import type { WebModule } from '../../../../src/utils/webModules'
import { bakeBones, bakeVertices, clipTable, exr, layout, meshes, restGeometry, skinned } from './vat'

export default {
  info: {
    id: 'vat',
    inputs: ['glb', 'gltf'],
    outputs: ['glb', 'exr', 'json'],
    options: {
      properties: {
        mode: { description: '`vertex`: position + normal of every vertex per frame (skinning, morphs and node animation). `bone`: one skin matrix per bone per frame, for meshes sharing the first skeleton (no morphs).', type: 'string', enum: ['vertex', 'bone'], default: 'vertex' },
        fps: { description: 'Frames sampled per second of each clip.', type: 'integer', minimum: 1, maximum: 120, default: 30 },
        max_size: { description: 'Largest texture side allowed (8192 is the WebGPU default limit; 4096 is safe on most WebGL2 phones). Wider frames wrap over several rows.', type: 'integer', enum: [2048, 4096, 8192, 16384], default: 8192 },
        half: { description: 'Half-float EXR (half the size). Off: 32-bit float, for large or far-from-origin meshes.', type: 'boolean', default: true },
      },
    },
  },

  async run({ input, options: o, step, log }) {
    // shortcut: no Draco/KTX2 decoders; bake from a meshopt or plain GLB
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(await (await fetch(convertFileSrc(input))).arrayBuffer(), '')
    const root = gltf.scene
    const clips = gltf.animations
    for (const m of meshes(root)) if (!m.geometry.attributes.normal) m.geometry.computeVertexNormals()
    const bone = o.mode === 'bone'
    if (bone && !skinned(root).length) throw new Error('Bone mode needs a skinned mesh; use vertex mode.')
    if (bone && skinned(root).some(m => m.geometry.morphAttributes.position)) log('bone mode drops morph targets; use vertex mode to keep them')
    const table = clipTable(clips, o.fps)
    const frames = table.reduce((s, c) => s + c.frames, 0)
    const vertices = (bone ? skinned(root) : meshes(root)).reduce((s, m) => s + m.geometry.attributes.position.count, 0)
    const bones = bone ? skinned(root)[0].skeleton.bones.length : 0
    const l = layout(bone ? bones * 3 : vertices, frames, o.max_size)
    // V2: refuse before sampling
    if (bone && l.rows > 1) throw new Error(`${bones} bones need ${bones * 3} texels per row, over max_size ${o.max_size}.`)
    if (clips.length && !l.fits) throw new Error(`${l.width}×${l.height} is over max_size ${o.max_size}: lower fps (${frames} frames × ${l.rows} rows) or raise max_size.`)
    log(clips.length ? `${l.width}×${l.height} (${frames} frames × ${l.rows} row${l.rows > 1 ? 's' : ''}), max_size ${o.max_size}` : 'no animation clips: only pivots (uv2/uv3) are baked')
    await step(0.1)

    const geo = mergeGeometries(restGeometry(root, bone ? 'bone' : 'vertex', bone ? undefined : l))
    if (!geo) throw new Error('Meshes differ in attributes or indexing and cannot be merged.')
    const files: Record<string, Uint8Array> = {}
    if (clips.length && bone) files['vat_bones.exr'] = await exr(bakeBones(root, clips, table, l), l, o.half)
    if (clips.length && !bone) {
      const { position, normal } = bakeVertices(root, clips, table, l)
      files['vat_position.exr'] = await exr(position, l, o.half)
      files['vat_normal.exr'] = await exr(normal, l, o.half)
    }
    await step(0.8)
    // shortcut: source materials are dropped (one plain material); UVs stay, so the runtime reapplies its own
    files['vat.glb'] = new Uint8Array(await new GLTFExporter().parseAsync(new Mesh(geo, new MeshStandardMaterial()), { binary: true }) as ArrayBuffer)
    const manifest = {
      mode: o.mode, ...l, vertices, bones, frames,
      textures: Object.keys(files).filter(f => f.endsWith('.exr')),
      clips: table,
      // how a runtime finds a texel; EXR stores frame row 0 as its last line, three's EXRLoader flips it back to row 0
      lookup: bone
        ? 'bone j row k of frame f: texel (3j + k, start + f); rows of the skin matrix, applied to bind-space POSITION with JOINTS_0/WEIGHTS_0'
        : 'vertex with TEXCOORD_1 = (col, off) at frame f: texel (col, (start + f) * rows + off); xyz = object-space position / normal',
      pivots: 'TEXCOORD_2 = pivot xy, TEXCOORD_3 = (pivot z, hierarchy depth)',
    }
    files['vat.json'] = new TextEncoder().encode(JSON.stringify(manifest, null, 2))
    return { data: manifest, files }
  },
} satisfies WebModule
