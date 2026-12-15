/** A triangle mesh as PLY carries it: positions, optional normals and UVs, triangle indices (polygons fanned). */
export interface PlyMesh { positions: Float32Array, normals?: Float32Array, uvs?: Float32Array, indices: Uint32Array }

const SIZE: Record<string, [number, string]> = {
  char: [1, 'Int8'], int8: [1, 'Int8'], uchar: [1, 'Uint8'], uint8: [1, 'Uint8'], short: [2, 'Int16'], int16: [2, 'Int16'], ushort: [2, 'Uint16'], uint16: [2, 'Uint16'],
  int: [4, 'Int32'], int32: [4, 'Int32'], uint: [4, 'Uint32'], uint32: [4, 'Uint32'], float: [4, 'Float32'], float32: [4, 'Float32'], double: [8, 'Float64'], float64: [8, 'Float64'],
}
interface Prop { name: string, type: string, list?: [string, string] }

/** Reads ASCII and binary (little or big endian) PLY: the `vertex` and `face` elements, other elements skipped. */
export function parsePly(bytes: Uint8Array): PlyMesh {
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 64 * 1024)))
  const end = head.indexOf('end_header')
  if (!head.startsWith('ply') || end < 0) throw new Error('not a PLY file (no `ply` magic or `end_header`)')
  const body = end + head.slice(end).indexOf('\n') + 1
  const elements: { name: string, count: number, props: Prop[] }[] = []
  let format = ''
  for (const line of head.slice(0, end).split(/\r?\n/)) {
    const w = line.trim().split(/\s+/)
    if (w[0] === 'format') format = w[1]
    else if (w[0] === 'element') elements.push({ name: w[1], count: +w[2], props: [] })
    else if (w[0] === 'property') elements.at(-1)!.props.push(w[1] === 'list' ? { name: w[4], type: '', list: [w[2], w[3]] } : { name: w[2], type: w[1] })
  }
  if (!['ascii', 'binary_little_endian', 'binary_big_endian'].includes(format)) throw new Error(`unsupported PLY format "${format}"`)

  // one reader for both encodings: next() returns the next scalar
  let next: (type: string) => number
  if (format === 'ascii') {
    const tokens = new TextDecoder().decode(bytes.subarray(body)).split(/\s+/).filter(Boolean)
    let i = 0
    next = () => +tokens[i++]
  }
  else {
    const view = new DataView(bytes.buffer, bytes.byteOffset + body)
    const little = format === 'binary_little_endian'
    let at = 0
    next = (type) => {
      const [size, kind] = SIZE[type] ?? (() => { throw new Error(`unknown PLY type "${type}"`) })()
      const v = (view as any)[`get${kind}`](at, little) as number
      at += size
      return v
    }
  }

  const pos: number[] = []
  const nrm: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  let hasN = false
  let hasUv = false
  for (const el of elements) {
    const names = el.props.map(p => p.name)
    if (el.name === 'vertex') {
      hasN = ['nx', 'ny', 'nz'].every(n => names.includes(n))
      const u = ['s', 'u', 'texture_u'].find(n => names.includes(n))
      const v = ['t', 'v', 'texture_v'].find(n => names.includes(n))
      hasUv = !!u && !!v
      for (let i = 0; i < el.count; i++) {
        const r: Record<string, number> = {}
        for (const p of el.props) {
          if (p.list) { for (let n = next(p.list[0]); n > 0; n--) next(p.list[1]) }
          else r[p.name] = next(p.type)
        }
        pos.push(r.x, r.y, r.z)
        if (hasN) nrm.push(r.nx, r.ny, r.nz)
        if (hasUv) uv.push(r[u!], 1 - r[v!]) // PLY v points up, glTF v points down
      }
    }
    else {
      for (let i = 0; i < el.count; i++) {
        for (const p of el.props) {
          if (!p.list) { next(p.type); continue }
          const poly = Array.from({ length: next(p.list[0]) }, () => next(p.list![1]))
          if (el.name === 'face' && /vertex_ind/.test(p.name)) for (let k = 1; k + 1 < poly.length; k++) idx.push(poly[0], poly[k], poly[k + 1])
        }
      }
    }
  }
  if (!pos.length) throw new Error('PLY has no vertices')
  if (!idx.length) throw new Error('PLY has no faces (point clouds cannot be baked)')
  return { positions: new Float32Array(pos), normals: hasN ? new Float32Array(nrm) : undefined, uvs: hasUv ? new Float32Array(uv) : undefined, indices: new Uint32Array(idx) }
}

/** Binary little-endian PLY: position, normal, then one float property per name in `extra` (values interleaved per vertex). */
export function writePly(m: PlyMesh, extra: { names: string[], values: Float32Array } = { names: [], values: new Float32Array() }) {
  const n = m.positions.length / 3
  const props = ['x', 'y', 'z', ...(m.normals ? ['nx', 'ny', 'nz'] : []), ...extra.names]
  const header = `ply\nformat binary_little_endian 1.0\ncomment graphics-mega-baker\nelement vertex ${n}\n${props.map(p => `property float ${p}\n`).join('')}element face ${m.indices.length / 3}\nproperty list uchar uint vertex_indices\nend_header\n`
  const head = new TextEncoder().encode(header)
  const stride = props.length * 4
  const out = new Uint8Array(head.length + n * stride + (m.indices.length / 3) * 13)
  out.set(head)
  const view = new DataView(out.buffer, head.length)
  const e = extra.names.length
  for (let i = 0; i < n; i++) {
    const row = [...m.positions.subarray(i * 3, i * 3 + 3), ...(m.normals ? m.normals.subarray(i * 3, i * 3 + 3) : []), ...extra.values.subarray(i * e, i * e + e)]
    row.forEach((v, k) => view.setFloat32(i * stride + k * 4, v, true))
  }
  for (let f = 0, at = n * stride; f < m.indices.length / 3; f++, at += 13) {
    view.setUint8(at, 3)
    for (let k = 0; k < 3; k++) view.setUint32(at + 1 + k * 4, m.indices[f * 3 + k], true)
  }
  return out
}
