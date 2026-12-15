// In-app twin of octim-baker's blender/octim_blender/bake.py: renders each bake camera of `views()` and returns the passes
// Baker.add_view takes (Diffuse Color, Combined.A, Normal, Depth.Z), so the rest of the port stays line for line.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { float, mrt, normalWorld, output, positionView, select, uniform, vec4 } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { parsePly } from '../../../../src/utils/ply'
import { boundingSphere, type views } from './octim'

type View = ReturnType<typeof views>[number]

/** The source as a three scene with every material swapped for an unlit one that keeps base colour, textures, vertex colours and alpha. */
export async function loadScene(url: string) {
  const bytes = await (await fetch(url)).arrayBuffer()
  let root: THREE.Object3D
  if (/\.ply$/i.test(url)) {
    const m = parsePly(new Uint8Array(bytes))
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(m.positions, 3)).setIndex(new THREE.BufferAttribute(m.indices, 1))
    if (m.normals) g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3))
    else g.computeVertexNormals()
    root = new THREE.Mesh(g, new THREE.MeshStandardMaterial())
  }
  else {
    root = (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, '')).scene
  }
  const scene = new THREE.Scene().add(root)
  scene.updateMatrixWorld(true)
  const pts: number[] = []
  const v = new THREE.Vector3()
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const p = mesh.geometry.getAttribute('position')
    for (let i = 0; i < p.count; i++) pts.push(...v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).toArray())
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(unlit) : unlit(mesh.material)
  })
  if (!pts.length) throw new Error('the scene has no geometry to bake')
  return { scene, ...boundingSphere(pts), triangles: countTriangles(root) }
}

function countTriangles(root: THREE.Object3D) {
  let n = 0
  root.traverse(o => (o as THREE.Mesh).isMesh && (n += ((o as THREE.Mesh).geometry.index?.count ?? (o as THREE.Mesh).geometry.getAttribute('position').count) / 3))
  return n
}

const facing = uniform(new THREE.Vector3())

// The Diffuse Color pass: base colour × texture × vertex colour, no lighting; alpha as glTF alphaMode says (OPAQUE ignores it).
function unlit(src: THREE.Material) {
  const m = src as THREE.MeshStandardMaterial
  const out = new THREE.MeshBasicNodeMaterial({ color: m.color, map: m.map, alphaMap: m.alphaMap, vertexColors: m.vertexColors, opacity: m.opacity, alphaTest: m.alphaTest, side: THREE.DoubleSide, blending: THREE.NoBlending })
  if (!m.transparent && !m.alphaTest) out.opacityNode = float(1)
  if (m.normalMap || m.bumpMap) { // the Normal pass sees normal and bump maps; basic materials skip them, so put back NodeMaterial's normal
    Object.assign(out, { normalMap: m.normalMap, normalScale: m.normalScale, normalMapType: m.normalMapType, bumpMap: m.bumpMap, bumpScale: m.bumpScale })
    out.setupNormal = THREE.NodeMaterial.prototype.setupNormal
  }
  return out
}

/** One renderer for a whole bake: MRT of [linear rgb, alpha] and [object normal facing the camera, distance from the camera plane]. */
export async function viewRenderer(cell: number) {
  const renderer = new THREE.WebGPURenderer({ antialias: false })
  await renderer.init()
  renderer.toneMapping = THREE.NoToneMapping
  renderer.setClearColor(0x000000, 0)
  const targets: THREE.RenderTarget[] = [] // one per sample: render them all, then read them back together
  const target = (n: number) => targets[n] ??= new THREE.RenderTarget(cell, cell, { count: 2, type: THREE.FloatType, depthBuffer: true })
  const front = normalWorld.mul(select(normalWorld.dot(facing).lessThan(0), -1, 1)) // the side the camera sees
  renderer.setMRT(mrt({ output, geo: vec4(front, positionView.z.negate()) }))
  const camera = new THREE.OrthographicCamera()

  /** The passes of one view, top row first, as Baker.add_view takes them (colour premultiplied by coverage). */
  async function render(scene: THREE.Scene, v: View, radius: number, center: THREE.Vector3Tuple, samples: number) {
    const k = Math.round(Math.sqrt(samples))
    const N = cell * cell
    const [color, alpha, normal, sum] = [new Float32Array(N * 3), new Float32Array(N), new Float32Array(N * 3), new Float32Array(N)]
    const distance = new Float32Array(N)
    camera.near = 0.5 * radius
    camera.far = 3.5 * radius
    camera.position.set(...v.position)
    camera.up.set(...v.up)
    camera.lookAt(...center)
    facing.value.set(...v.direction)
    const reads = []
    for (let n = 0; n < k * k; n++) { // stratified sub-texel offsets: the anti-aliased coverage Cycles' samples give
      const [dx, dy] = [n % k, (n / k) | 0].map(x => ((x + 0.5) / k - 0.5) * (2 * radius / cell))
      Object.assign(camera, { left: -radius + dx, right: radius + dx, top: radius + dy, bottom: -radius + dy })
      camera.updateProjectionMatrix()
      const rt = target(n)
      rt.textures.forEach((x, i) => (x.name = ['output', 'geo'][i])) // MRT outputs bind to targets by name
      renderer.setRenderTarget(rt)
      renderer.render(scene, camera)
      reads.push(Promise.all([0, 1].map(i => renderer.readRenderTargetPixelsAsync(rt, 0, 0, cell, cell, i))) as Promise<Float32Array[]>)
    }
    for (const [c, g] of await Promise.all(reads)) {
      for (let t = 0; t < N; t++) {
        const a = c[t * 4 + 3]
        if (!(a > 0)) continue
        for (let q = 0; q < 3; q++) {
          color[t * 3 + q] += c[t * 4 + q] * a
          normal[t * 3 + q] += g[t * 4 + q] * a
        }
        alpha[t] += a
        sum[t] += g[t * 4 + 3] * a
      }
    }
    for (let t = 0; t < N; t++) {
      distance[t] = alpha[t] > 0 ? sum[t] / alpha[t] : Infinity
      alpha[t] /= k * k
      for (let q = 0; q < 3; q++) color[t * 3 + q] /= k * k
    }
    renderer.setRenderTarget(null)
    return { color, alpha, normal, distance }
  }

  return { render, dispose: () => { targets.forEach(t => t.dispose()); renderer.dispose() } }
}
