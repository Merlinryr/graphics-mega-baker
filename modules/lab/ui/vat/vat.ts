import { EXRExporter } from 'three/addons/exporters/EXRExporter.js'
import { type AnimationClip, AnimationMixer, BufferAttribute, type BufferGeometry, DataTexture, FloatType, HalfFloatType, LoopOnce, Matrix3, Matrix4, type Mesh, type Object3D, RGBAFormat, type SkinnedMesh, Vector3 } from 'three'

export type Mode = 'vertex' | 'bone'
/** One clip's frames in the texture: frame f of the clip sits at frame row `start + f`. */
export interface Clip { name: string, start: number, frames: number, fps: number, duration: number }
/** `texels` per frame wrapped over `rows` rows of `width`; frame row r, texel i → (i % width, r * rows + ⌊i / width⌋). */
export interface Layout { width: number, height: number, rows: number }

export const meshes = (root: Object3D) => {
  const out: Mesh[] = []
  root.traverse(o => (o as Mesh).isMesh && out.push(o as Mesh))
  return out
}

export function clipTable(clips: AnimationClip[], fps: number): Clip[] {
  let start = 0
  return clips.map((c) => {
    const frames = Math.round(c.duration * fps) + 1 // both ends, so a non-looping clip keeps its last pose
    const clip = { name: c.name, start, frames, fps, duration: c.duration }
    start += frames
    return clip
  })
}

/** Size for `texels` per frame over `frames` frames, wrapped when wider than `max`; `fits` is the V2 check, made before any sampling. */
export function layout(texels: number, frames: number, max: number) {
  const rows = Math.ceil(texels / max)
  const l: Layout = { width: Math.ceil(texels / rows), height: frames * rows, rows }
  return { ...l, fits: l.height <= max }
}

/** Poses `root` at every frame of every clip and calls `each(frameRow)`; world matrices are fresh. */
function sample(root: Object3D, clips: AnimationClip[], table: Clip[], each: (row: number) => void) {
  const mixer = new AnimationMixer(root)
  for (const [i, c] of clips.entries()) {
    mixer.stopAllAction() // restores what the previous clip animated and this one does not
    const a = mixer.clipAction(c).setLoop(LoopOnce, 1)
    a.clampWhenFinished = true
    a.play()
    for (let f = 0; f < table[i].frames; f++) {
      mixer.setTime(Math.min(f / table[i].fps, c.duration))
      root.updateMatrixWorld(true)
      each(table[i].start + f)
    }
  }
  mixer.stopAllAction()
  root.updateMatrixWorld(true)
}

const tmp = new Vector3()
const origin = new Vector3()
/** The morphed, skinned normal in mesh space, as three's shaders compute it (linear part of the blended skin matrix). */
function vertexNormal(m: Mesh, i: number, n: Vector3) {
  const g = m.geometry
  n.fromBufferAttribute(g.attributes.normal, i)
  const base = n.clone()
  const w = m.morphTargetInfluences
  for (const [k, t] of (g.morphAttributes.normal ?? []).entries()) {
    if (!w?.[k]) continue
    tmp.fromBufferAttribute(t, i)
    n.addScaledVector(g.morphTargetsRelative ? tmp : tmp.sub(base), w[k])
  }
  if (!(m as SkinnedMesh).isSkinnedMesh) return n
  // skinning is affine, so skin(n) − skin(0) is its linear part applied to n
  ;(m as SkinnedMesh).applyBoneTransform(i, origin.set(0, 0, 0))
  return (m as SkinnedMesh).applyBoneTransform(i, n).sub(origin)
}

/** R1: object-space position and normal of every vertex of every mesh, per frame (RGBA f32, alpha 1). */
export function bakeVertices(root: Object3D, clips: AnimationClip[], table: Clip[], l: Layout) {
  const parts = meshes(root)
  const position = new Float32Array(l.width * l.height * 4)
  const normal = new Float32Array(l.width * l.height * 4)
  const p = new Vector3()
  const n = new Vector3()
  const nm = new Matrix3()
  sample(root, clips, table, (row) => {
    let v = 0
    for (const m of parts) {
      nm.getNormalMatrix(m.matrixWorld)
      for (let i = 0; i < m.geometry.attributes.position.count; i++, v++) {
        const t = ((row * l.rows + Math.floor(v / l.width)) * l.width + (v % l.width)) * 4
        m.getVertexPosition(i, p).applyMatrix4(m.matrixWorld)
        vertexNormal(m, i, n).applyMatrix3(nm).normalize()
        position.set([p.x, p.y, p.z, 1], t)
        normal.set([n.x, n.y, n.z, 1], t)
      }
    }
  })
  return { position, normal }
}

/** The skinned meshes that share the first skeleton's bones (GLTFLoader gives each skinned node its own Skeleton object). */
export function skinned(root: Object3D) {
  const all = meshes(root).filter(m => (m as SkinnedMesh).isSkinnedMesh) as SkinnedMesh[]
  const bones = all[0]?.skeleton.bones
  return all.filter(m => m.skeleton.bones.length === bones.length && m.skeleton.bones.every((b, i) => b === bones[i]))
}

/**
 * R2: per frame, bone j's skin matrix (bone world × inverse bind) as three texels: its rows, RGBA = (m0, m1, m2, translation).
 * Played back on bind-space geometry (`restGeometry` 'bone'): p' = Σ wₖ · B(jₖ) · p.
 */
export function bakeBones(root: Object3D, clips: AnimationClip[], table: Clip[], l: Layout) {
  const { bones, boneInverses } = skinned(root)[0].skeleton
  const out = new Float32Array(l.width * l.height * 4)
  const b = new Matrix4()
  sample(root, clips, table, (row) => {
    bones.forEach((bone, j) => {
      const e = b.multiplyMatrices(bone.matrixWorld, boneInverses[j]).elements // column-major
      for (let r = 0; r < 3; r++) out.set([e[r], e[r + 4], e[r + 8], e[r + 12]], (row * l.width + j * 3 + r) * 4)
    })
  })
  return out
}

/**
 * The geometry the textures play back on, one per baked mesh, in bake order (rest pose):
 * 'vertex' → object space with `uv1` = (texel column, row offset); 'bone' → bind space with skinIndex/skinWeight.
 * R4 pivot painting: `uv2` = pivot xy, `uv3` = (pivot z, hierarchy depth); the pivot is the mesh node's object-space origin.
 */
export function restGeometry(root: Object3D, mode: Mode, l?: Layout) {
  root.updateMatrixWorld(true)
  const parts = mode === 'bone' ? skinned(root) : meshes(root)
  const keep = ['position', 'normal', 'uv', ...(mode === 'bone' ? ['skinIndex', 'skinWeight'] : [])]
  const withUv = parts.every(m => m.geometry.attributes.uv)
  // shortcut: depth counts scene-graph ancestors, so a multi-primitive glTF mesh (a Group of meshes) is one level deeper
  const depth = (o: Object3D): number => (o.parent && o.parent !== root ? 1 + depth(o.parent) : 0)
  const minDepth = Math.min(...parts.map(depth))
  let v = 0
  return parts.map((m) => {
    const g: BufferGeometry = m.geometry.clone()
    for (const k of Object.keys(g.attributes)) if (!keep.includes(k) || (k === 'uv' && !withUv)) g.deleteAttribute(k)
    g.morphAttributes = {}
    g.applyMatrix4(mode === 'bone' ? (m as SkinnedMesh).bindMatrix : m.matrixWorld)
    const n = g.attributes.position.count
    const pivot = new Vector3().setFromMatrixPosition(m.matrixWorld)
    const d = depth(m) - minDepth
    const at = (f: (i: number) => [number, number]) => new BufferAttribute(Float32Array.from({ length: n * 2 }, (_, k) => f(k >> 1)[k & 1]), 2)
    if (l) g.setAttribute('uv1', at(i => [(v + i) % l.width, Math.floor((v + i) / l.width)]))
    g.setAttribute('uv2', at(() => [pivot.x, pivot.y]))
    g.setAttribute('uv3', at(() => [pivot.z, d]))
    v += n
    return g
  })
}

/** RGBA f32 texels as an OpenEXR (ZIP, half or float); EXR line 0 is the top, so frame row 0 is the file's last line (three's EXRLoader undoes it). */
export const exr = (data: Float32Array, l: Layout, half: boolean) =>
  new EXRExporter().parse(new DataTexture(data, l.width, l.height, RGBAFormat, FloatType), { type: half ? HalfFloatType : FloatType })
