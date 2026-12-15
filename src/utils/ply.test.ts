import { describe, expect, it } from 'vitest'
import { parsePly, writePly } from './ply'

const quad = `ply
format ascii 1.0
element vertex 4
property float x
property float y
property float z
property float nx
property float ny
property float nz
property float s
property float t
element face 1
property list uchar int vertex_indices
end_header
0 0 0 0 0 1 0 0
1 0 0 0 0 1 1 0
1 1 0 0 0 1 1 1
0 1 0 0 0 1 0 1
4 0 1 2 3
`

describe('ply', () => {
  it('reads ASCII, fans polygons into triangles and flips v to glTF', () => {
    const m = parsePly(new TextEncoder().encode(quad))
    expect(Array.from(m.indices)).toEqual([0, 1, 2, 0, 2, 3])
    expect(Array.from(m.normals!.subarray(0, 3))).toEqual([0, 0, 1])
    expect(Array.from(m.uvs!.subarray(4, 6))).toEqual([1, 0])
  })

  it('round-trips through binary with extra per-vertex properties', () => {
    const m = parsePly(new TextEncoder().encode(quad))
    const bytes = writePly(m, { names: ['vis_a', 'vis_b'], values: Float32Array.from({ length: 8 }, (_, i) => i / 8) })
    const back = parsePly(bytes)
    expect(Array.from(back.positions)).toEqual(Array.from(m.positions))
    expect(Array.from(back.normals!)).toEqual(Array.from(m.normals!))
    expect(Array.from(back.indices)).toEqual(Array.from(m.indices))
    expect(new TextDecoder().decode(bytes.subarray(0, 300))).toContain('property float vis_b')
  })

  it('rejects point clouds', () => {
    expect(() => parsePly(new TextEncoder().encode(quad.replace('element face 1', 'element face 0').replace('4 0 1 2 3\n', '')))).toThrow(/no faces/)
  })
})
