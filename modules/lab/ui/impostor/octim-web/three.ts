// Vendored 1:1 from octim-baker web/src/three.ts @5382afa (https://github.com/Merlinryr/octim-baker). Keep in sync; don't edit here.
/**
 * three.js adapter (entry `octim-web/three`): a GLTFLoader plugin that turns the OCTIM_octahedral_impostor mesh into
 * an instanced impostor with a TSL material. Needs WebGPURenderer (WebGPU, or its WebGL2 fallback).
 * The TSL below ports the math of shaders.ts line for line (vertex: frames + strip card; fragment: 3-frame blend with
 * one parallax step). Keep both in sync; the M05 V1 pixel diff against the M04 renderer checks it.
 */
import * as THREE from "three/webgpu";
import {
  Discard, Fn, abs, dFdx, dFdy, log2, attribute, cameraPosition, cameraViewMatrix, clamp, cross, dot, float, floor,
  int, ivec2, length, max, min, mix, modelNormalMatrix, modelWorldMatrixInverse, normalize, property, select, sqrt, step, texture,
  textureLoad, uniform, varyingProperty, vec2, vec3, vec4,
} from "three/tsl";
import { cardIndices, cardVertices } from "./card";
import { EXT, decodeGltf, decodeImages, stripRow, type Impostor, type ImpostorImages } from "./decode";

type N = any; // TSL nodes: three's node typings are too loose to help here

export interface ImpostorMaterialOptions {
  /** Blend the 3 nearest views (default true). */
  blend?: boolean;
  /** Cut the card to the silhouette strips (default true). */
  strips?: boolean;
  /** One depth-parallax step (default true). */
  parallax?: boolean;
  /** Debug: fill the whole card, green where alpha passes, red elsewhere (default false). */
  debugCard?: boolean;
}

/** GLTFLoader plugin: `new GLTFLoader().register((parser) => new OctimLoaderPlugin(parser))`. */
export class OctimLoaderPlugin {
  readonly name = EXT;
  constructor(private parser: any, private options: ImpostorMaterialOptions = {}) {}

  loadMesh(meshIndex: number): Promise<THREE.Mesh> | null {
    const ext = this.parser.json.meshes[meshIndex].extensions?.[EXT];
    if (!ext) return null; // sync null: let the loader handle it
    return this.parser.getDependency("buffer", 0).then(async (bin: ArrayBuffer) => {
      const impostor = decodeGltf(this.parser.json, bin);
      if (impostor.version < 2) return createImpostorMesh(impostor, await decodeImages(impostor), this.options);
      // v2 (KTX2): GLTFLoader's KHR_texture_basisu path transcodes each page (needs GLTFLoader.setKTX2Loader);
      // colour space comes from the file. Several pages become one array texture (spec §4.7).
      const atlas = async (infos: { index: number }[]) => {
        const pages = await Promise.all(infos.map((i) => this.parser.getDependency("texture", i.index)));
        return pages.length === 1 ? pages[0] : stackPages(pages);
      };
      const [albedo, normalDepth, depth] = await Promise.all([ext.albedo, ext.normalDepth, ext.depth].map(atlas));
      return createImpostorMesh(impostor, { albedo, normalDepth, depth }, this.options);
    });
  }
}

/** Atlases as decoded v1 bitmaps (decodeImages) or ready three.js textures: transcoded KTX2, one 2D texture or one
 *  array texture with a layer per page. `depth` only in v2. */
export interface ImpostorTextures {
  albedo: ImageBitmap | THREE.Texture;
  normalDepth: ImageBitmap | THREE.Texture;
  depth?: THREE.Texture;
}

/** Stack transcoded pages into one array texture: layers concatenated per mip level, as three uploads them. */
function stackPages(pages: THREE.CompressedTexture[]) {
  const [first] = pages, { width, height } = first.image;
  if (pages.some((p) => p.format !== first.format || p.image.width !== width || p.image.height !== height || p.mipmaps.length !== first.mipmaps.length))
    throw new Error("atlas pages differ in GPU format or size");
  const mipmaps = first.mipmaps.map((m: any, level: number) => {
    const data = new Uint8Array(m.data.byteLength * pages.length);
    pages.forEach((p: any, k) => data.set(new Uint8Array(p.mipmaps[level].data.buffer, p.mipmaps[level].data.byteOffset, m.data.byteLength), k * m.data.byteLength));
    return { data, width: m.width, height: m.height };
  });
  const t = new THREE.CompressedArrayTexture(mipmaps as any, width, height, pages.length, first.format, first.type);
  Object.assign(t, { colorSpace: first.colorSpace, minFilter: first.minFilter, magFilter: first.magFilter, wrapS: first.wrapS,
    wrapT: first.wrapT, flipY: false, generateMipmaps: false, needsUpdate: true });
  pages.forEach((p) => { p.dispose(); p.mipmaps = []; }); // the loader caches the page objects: drop their copy of the data
  return t;
}

/** Mesh drawing instances of one impostor. Local origin = capture center. Default: one instance at the origin. */
export function createImpostorMesh(impostor: Impostor, images: ImpostorTextures, options: ImpostorMaterialOptions = {}) {
  const geometry = new THREE.InstancedBufferGeometry();
  const r = impostor.radius;
  geometry.setAttribute("strip", new THREE.BufferAttribute(cardVertices, 2));
  geometry.setAttribute("position", new THREE.BufferAttribute( // spec §7 card, only for bounds
    new Float32Array(Array.from({ length: 32 }, (_, v) => {
      const side = cardVertices[2 * v], sy = cardVertices[2 * v + 1], row = Math.floor(sy / 2);
      return [r * (2 * side - 1), r * ((2 * (row + sy - 2 * row)) / 8 - 1), 0];
    }).flat()), 3));
  geometry.setIndex(new THREE.BufferAttribute(cardIndices, 1));
  const mesh = new THREE.Mesh(geometry, createImpostorMaterial(impostor, images, options));
  mesh.frustumCulled = false; // the card moves in the vertex shader; instances can be anywhere
  mesh.userData.octim = impostor;
  mesh.userData.octimTextures = images; // reuse to rebuild the material with other options
  setInstances(mesh, new Float32Array([0, 0, 0, 1]));
  return mesh;
}

/** Instance data: xyz (local space of the mesh) + uniform scale per instance, see `instanceData`. No rotation. */
export function setInstances(mesh: THREE.Mesh, data: Float32Array) {
  const geometry = mesh.geometry as THREE.InstancedBufferGeometry;
  geometry.setAttribute("octimInstance", new THREE.InstancedBufferAttribute(data, 4));
  geometry.instanceCount = data.length / 4;
}

export function createImpostorMaterial(impostor: Impostor, images: ImpostorTextures, options: ImpostorMaterialOptions = {}) {
  const { blend = true, strips = true, parallax = true, debugCard = false } = options;
  const n = impostor.grid, n1 = n - 1, hemi = impostor.layout === "hemi";
  const R = uniform(impostor.radius), cutoff = uniform(impostor.alphaCutoff);

  // strip table as floats (WebGPU cannot read integer textures through TSL): texel (view k, row) = (left, right, silhouette)
  const table = new Float32Array(n * n * 8 * 4);
  for (let k = 0; k < n * n; k++)
    for (let row = 0; row < 8; row++) table.set([...(stripRow(impostor, k, row) ?? [1, 0]), impostor.silhouette[k], 0], (row * n * n + k) * 4);
  const tableTex = new THREE.DataTexture(table, n * n, 8, THREE.RGBAFormat, THREE.FloatType);
  Object.assign(tableTex, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, needsUpdate: true });
  const atlas = (image: ImageBitmap | THREE.Texture, colorSpace: string) => { // spec §4.5: no premultiplication, top row first
    if (image instanceof THREE.Texture) return image; // already set up by its loader (KTX2: colour space from the file)
    const t = new THREE.Texture(image);
    Object.assign(t, { flipY: false, premultiplyAlpha: false, generateMipmaps: true, colorSpace, needsUpdate: true,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    return t;
  };
  const albedoTex = atlas(images.albedo, THREE.SRGBColorSpace), ndTex = atlas(images.normalDepth, THREE.NoColorSpace);
  const depthTex = images.depth; // v2: depth in R of its own atlas (spec §4.6)
  // pages (spec §4.7): v1 and single-page files are one page of N x N views, so the same maths covers them
  const P = impostor.pageCells, PN = Math.ceil(n / P), paged = (albedoTex as any).isCompressedArrayTexture === true;

  const sgn = (x: N) => select(x.greaterThanEqual(0), float(1), float(-1));
  const fold = (p: N) => vec2(float(1).sub(abs(p.y)).mul(sgn(p.x)), float(1).sub(abs(p.x)).mul(sgn(p.y)));
  const gridOf = (d: N): N => {
    let q: N;
    if (hemi) {
      const a = vec3(d.x, d.z.negate(), max(d.y, 0));
      const p = a.xy.div(max(abs(a.x).add(abs(a.y)).add(a.z), 1e-8)).toVar();
      q = vec2(p.x.add(p.y), p.x.sub(p.y));
    } else {
      const a = vec3(d.x, d.z.negate(), d.y);
      const p = a.xy.div(abs(a.x).add(abs(a.y)).add(abs(a.z))).toVar();
      q = select(a.z.lessThan(0), fold(p), p);
    }
    return q.mul(0.5).add(0.5).mul(n1);
  };
  const frameDir = (ij: N): N => {
    const e = ij.div(n1).mul(2).sub(1).toVar();
    let p: N, z: N;
    if (hemi) {
      p = vec2(e.x.add(e.y), e.x.sub(e.y)).mul(0.5).toVar();
      z = float(1).sub(abs(p.x)).sub(abs(p.y));
    } else {
      z = float(1).sub(abs(e.x)).sub(abs(e.y)).toVar();
      p = select(z.lessThan(0), fold(e), e).toVar();
    }
    return normalize(vec3(p.x, z, p.y.negate()));
  };
  const frameRight = (f: N): N => {
    const c = cross(vec3(0, 1, 0), f).toVar();
    return select(length(c).lessThan(1e-6), vec3(1, 0, 0), normalize(c));
  };
  const texel = (k: N, row: N): N => textureLoad(texture(tableTex), ivec2(k, row));
  const unite = (a: N, b: N) => vec2(min(a.x, b.x), max(a.y, b.y));
  const rowBounds = (ij: N, d: N, rightC: N, row: N): N => {
    const rowF = float(row).toVar();
    const rowDist = max(0, max(rowF.div(8).sub(0.5), float(0.5).sub(rowF.add(1).div(8)))).toVar();
    const k = int(ij.y).mul(n).add(int(ij.x)).toVar();
    const rk = frameRight(frameDir(ij)).toVar();
    const rkC = normalize(rk.sub(d.mul(dot(rk, d))).add(rightC.mul(0.0001)));
    const c = dot(rkC, rightC).toVar();
    const sinRoll = sqrt(max(float(1).sub(c.mul(c)), 0)).toVar();
    const own = texel(k, row).toVar();
    const near = unite(own.xy, unite(texel(k, max(row.sub(1), 0)).xy, texel(k, min(row.add(1), 7)).xy));
    const edges = select(sinRoll.greaterThan(0.01), near, own.xy).toVar();
    const grown = select(edges.x.lessThanEqual(edges.y), vec2(edges.x.sub(sinRoll.mul(0.5)), edges.y.add(sinRoll.mul(0.5))), edges);
    const rows = select(sinRoll.greaterThan(0.24), vec2(0, 1), grown).toVar();
    const sil = own.z;
    const h = sqrt(max(sil.mul(sil).sub(rowDist.mul(rowDist)), 0));
    const circle = select(sil.greaterThan(rowDist), vec2(float(0.5).sub(h), float(0.5).add(h)), vec2(1, 0)).toVar();
    return vec2(max(rows.x, circle.x), min(rows.y, circle.y));
  };
  // boundary b (0..8) between rows b-1 and b: both strips' vertices there get the same x, so the card has no cracks
  const boundaryBounds = (ij: N, d: N, rightC: N, b: N): N =>
    unite(rowBounds(ij, d, rightC, max(b.sub(1), 0)), rowBounds(ij, d, rightC, min(b, 7)));

  const vPf = varyingProperty("vec3", "vPf"), vCam = varyingProperty("vec3", "vCam");
  const vA = varyingProperty("vec2", "vA"), vB = varyingProperty("vec2", "vB"), vC = varyingProperty("vec2", "vC");
  const vW = varyingProperty("vec3", "vW");

  const vertex = Fn(() => {
    const strip = attribute("strip", "vec2"), inst = attribute("octimInstance", "vec4");
    const camO = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz.sub(inst.xyz).div(inst.w).toVar();
    const d = normalize(camO).toVar();
    const g = gridOf(d).toVar();
    let a: N, b: N, c: N, w: N;
    if (blend) {
      const base = clamp(floor(g), vec2(0), vec2(n1 - 1)).toVar();
      const f = clamp(g.sub(base), vec2(0), vec2(1)).toVar();
      a = base;
      b = base.add(select(f.x.greaterThan(f.y), vec2(1, 0), vec2(0, 1)));
      c = base.add(1);
      w = vec3(float(1).sub(max(f.x, f.y)), abs(f.x.sub(f.y)), min(f.x, f.y));
    } else {
      a = b = c = clamp(floor(g.add(0.5)), vec2(0), vec2(n1));
      w = vec3(1, 0, 0);
    }
    const rightC = normalize(cross(vec3(0, 1, 0), d.add(vec3(0.0001, 0, 0)))).toVar();
    const upC = cross(d, rightC);
    const bndF = strip.y.sub(floor(strip.y.mul(0.5))).toVar(); // (side, 2r + top) -> boundary r + top
    const bnd = int(bndF).toVar();
    const ys = bndF.div(8);
    let xs: N = strip.x;
    if (strips) {
      const ba = boundaryBounds(a, d, rightC, bnd).toVar();
      const bb = boundaryBounds(b, d, rightC, bnd).toVar();
      const bc = boundaryBounds(c, d, rightC, bnd).toVar();
      const lo = min(ba.x, min(bb.x, bc.x)).sub(1 / 32).toVar();
      const hi = max(ba.y, max(bb.y, bc.y)).add(1 / 32).toVar();
      xs = select(lo.greaterThan(hi), float(0.5), clamp(mix(lo, hi, strip.x), 0, 1));
    }
    const p = rightC.mul(xs.mul(2).sub(1).mul(R)).add(upC.mul(ys.mul(2).sub(1).mul(R))).toVar();
    vPf.assign(p); vCam.assign(camO); vA.assign(a); vB.assign(b); vC.assign(c); vW.assign(w);
    return inst.xyz.add(p.mul(inst.w)); // local position: three's lights, fog and shadows see the card where it is
  });

  const S = (albedoTex.image as { width: number }).width / P; // cell size in texels
  const atlasAt = (tex: THREE.Texture, cell: N, q: N, lod: N): N => {
    const c = clamp(q, vec2(0.002), vec2(0.998));
    const ci: N = floor(cell.add(0.5)).toVar(); // cells arrive interpolated: round before picking the page
    const page: N = floor(ci.div(P)).toVar(), local: N = ci.sub(page.mul(P));
    const s = texture(tex, vec2(local.x.add(c.x).div(P), float(1).sub(local.y.add(c.y).div(P)))).level(lod);
    return paged ? s.depth(int(page.y.mul(PN).add(page.x))) : s;
  };
  const depthAt = (cell: N, q: N, lod: N): N => (depthTex ? atlasAt(depthTex, cell, q, lod).r : atlasAt(ndTex, cell, q, lod).a);
  const sampleFrame = (cell: N, dv: N, weight: N) => {
    const f = frameDir(cell).toVar();
    const r = frameRight(f).toVar();
    const up = cross(f, r).toVar();
    const df = max(dot(dv, f), 0.05).toVar();
    const pk = vPf.sub(dv.mul(dot(vPf, f).div(df)));
    const q = vec2(dot(pk, r), dot(pk, up)).div(R.mul(2)).add(0.5).toVar();
    const lod = clamp(log2(max(length(dFdx(q)), length(dFdy(q))).mul(S)), 0, 3).toVar(); // spec §4.5: before the shift
    if (parallax) {
      const depth = depthAt(cell, q, lod);
      q.assign(q.add(vec2(dot(dv, r), dot(dv, up)).div(df).mul(float(0.5).sub(depth))));
    }
    const inside = step(0, q.x).mul(step(0, q.y)).mul(step(q.x, 1)).mul(step(q.y, 1));
    const col = atlasAt(albedoTex, cell, q, lod).toVar();
    const nd = atlasAt(ndTex, cell, q, lod);
    return { rgb: col.rgb, a: col.a.mul(inside).mul(weight).toVar(), n: nd.rgb.mul(2).sub(1) };
  };

  const normal = property("vec3", "octimNormal"); // view space, written by the colour pass
  const fragment = Fn(() => {
    const dv = normalize(vCam.sub(vPf)).toVar();
    const sa = sampleFrame(vA, dv, vW.x), sb = sampleFrame(vB, dv, vW.y), sc = sampleFrame(vC, dv, vW.z);
    const alpha = sa.a.add(sb.a).add(sc.a).toVar();
    if (debugCard) return vec4(select(alpha.greaterThanEqual(cutoff), vec3(0.2, 0.9, 0.3), vec3(0.9, 0.2, 0.2)), 1);
    Discard(alpha.lessThan(cutoff));
    const rgb = sa.rgb.mul(sa.a).add(sb.rgb.mul(sb.a)).add(sc.rgb.mul(sc.a)).div(alpha);
    const nrm = normalize(sa.n.mul(sa.a).add(sb.n.mul(sb.a)).add(sc.n.mul(sc.a)).add(vec3(0, 0.0001, 0)));
    normal.assign(cameraViewMatrix.mul(vec4(modelNormalMatrix.mul(nrm), 0)).xyz); // baked normals are object space
    return vec4(rgb, 1);
  });

  // lit by the scene like any mesh. shortcut: lights hit the card plane, not the parallax surface (point lights within ~R are off)
  const material = debugCard ? new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide })
    : new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 1, metalness: 0 });
  material.positionNode = vertex();
  material.colorNode = fragment(); // built before normalNode (NodeMaterial.setup), so it can fill `normal`
  material.normalNode = normalize(normal);
  material.userData.octim = { cutoff };
  return material;
}
