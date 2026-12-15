// Vendored 1:1 from octim-baker web/src/decode.ts @5382afa (https://github.com/Merlinryr/octim-baker). Keep in sync; don't edit here.
/** Decode an OCTIM_octahedral_impostor GLB (spec/README.md). API-agnostic, no dependencies. */

export const EXT = "OCTIM_octahedral_impostor";
export const VERSION = 2;

export interface Impostor {
  version: number;
  layout: "hemi" | "full";
  /** Views per side (N). */
  grid: number;
  /** Capture-sphere radius (R), mesh units. */
  radius: number;
  /** Capture-sphere center in the source object's space. */
  center: [number, number, number];
  alphaCutoff: number;
  /** Strip table, 2 words [L, R] per view, view k = j * N + i (spec §5). */
  strips: Uint32Array;
  /** Silhouette radius per view, cell units (spec §6). */
  silhouette: Float32Array;
  /** Views per page side (spec §4.7); v1 files are one page, pageCells = grid. */
  pageCells: number;
  /** Encoded atlas pages (PNG / WebP / KTX2 bytes), page p = pj * ceil(N / pageCells) + pi.
   *  `depth` only in v2, where it replaces normalDepth's alpha. */
  albedo: Blob[];
  normalDepth: Blob[];
  depth?: Blob[];
}

/** Decoded v1 atlases (one page each). */
export interface ImpostorImages {
  albedo: ImageBitmap;
  normalDepth: ImageBitmap;
}

type Json = Record<string, any>;

export function decode(buffer: ArrayBuffer): Impostor {
  const view = new DataView(buffer);
  if (buffer.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB file");
  if (view.getUint32(4, true) !== 2) throw new Error(`unsupported GLB version ${view.getUint32(4, true)}`);
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) throw new Error("first GLB chunk is not JSON");
  const gltf: Json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
  const binStart = 20 + jsonLength + 8;
  if (binStart > buffer.byteLength) throw new Error("GLB has no binary chunk");
  return decodeGltf(gltf, buffer, binStart);
}

/** Decode from parsed glTF JSON and its buffer 0 (`binStart` = where buffer 0 starts in `buffer`). Used by loader plugins. */
export function decodeGltf(gltf: Json, buffer: ArrayBuffer, binStart = 0): Impostor {
  const meshes = (gltf.meshes ?? []).filter((m: Json) => m.extensions?.[EXT]);
  if (meshes.length !== 1) throw new Error(`expected 1 mesh with ${EXT}, found ${meshes.length}`);
  const ext: Json = meshes[0].extensions[EXT];
  if (!(ext.version >= 1)) throw new Error("extension has no valid version");
  if (ext.version > VERSION) throw new Error(`${EXT} version ${ext.version} is newer than ${VERSION}`);
  if ((ext.version >= 2) !== ("depth" in ext)) throw new Error(`version ${ext.version} ${ext.version >= 2 ? "needs" : "cannot have"} a depth atlas`);
  if (ext.layout !== "hemi" && ext.layout !== "full") throw new Error(`unknown layout ${ext.layout}`);
  const n: number = ext.grid;
  if (!Number.isInteger(n) || n < 2) throw new Error(`invalid grid ${n}`);
  const cells: number = ext.version >= 2 ? ext.pageCells : n;
  if (!Number.isInteger(cells) || cells < 1 || cells > n) throw new Error(`invalid pageCells ${cells}`);
  const pageCount = Math.ceil(n / cells) ** 2;

  const bytesOf = (bufferView: number): Uint8Array => {
    const bv = gltf.bufferViews[bufferView];
    return new Uint8Array(buffer, binStart + (bv.byteOffset ?? 0), bv.byteLength);
  };
  const accessorBytes = (index: number, componentType: number, type: string, size: number): ArrayBuffer => {
    const acc = gltf.accessors[index];
    if (acc.componentType !== componentType || acc.type !== type || acc.count !== n * n)
      throw new Error(`accessor ${index}: expected ${componentType} ${type} x${n * n}`);
    const bv = gltf.bufferViews[acc.bufferView];
    const start = binStart + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    return buffer.slice(start, start + n * n * size); // copy: aligned and detached from the file
  };
  const pages = (info: Json): Blob[] => {
    const infos = (ext.version >= 2 ? info : [info]) as Json[];
    if (!Array.isArray(infos) || infos.length !== pageCount) throw new Error(`expected ${pageCount} atlas page(s)`);
    return infos.map((textureInfo) => {
      const tex = gltf.textures[textureInfo.index];
      const source = tex.source ?? tex.extensions?.EXT_texture_webp?.source ?? tex.extensions?.KHR_texture_basisu?.source;
      const img = gltf.images[source];
      return new Blob([bytesOf(img.bufferView) as BlobPart], { type: img.mimeType });
    });
  };

  return {
    version: ext.version,
    layout: ext.layout,
    grid: n,
    radius: ext.radius,
    center: ext.center,
    alphaCutoff: ext.alphaCutoff ?? 0.5,
    strips: new Uint32Array(accessorBytes(ext.strips, 5123, "VEC4", 8)),
    silhouette: new Float32Array(accessorBytes(ext.silhouette, 5126, "SCALAR", 4)),
    pageCells: cells,
    albedo: pages(ext.albedo),
    normalDepth: pages(ext.normalDepth),
    ...(ext.depth ? { depth: pages(ext.depth) } : {}),
  };
}

/** Decode v1 atlases without premultiplying alpha or converting colour spaces (spec §4.5). */
export async function decodeImages(impostor: Impostor): Promise<ImpostorImages> {
  if (impostor.version >= 2) throw new Error("v2 atlases (KTX2, pages) need the three.js adapter with GLTFLoader.setKTX2Loader");
  const opts: ImageBitmapOptions = { premultiplyAlpha: "none", colorSpaceConversion: "none" };
  const [albedo, normalDepth] = await Promise.all([impostor.albedo[0], impostor.normalDepth[0]].map((b) => createImageBitmap(b, opts)));
  return { albedo, normalDepth };
}

/** Cell [i, j] of the view nearest to a unit direction (impostor -> viewer), spec §3. */
export function nearestView(impostor: Impostor, d: ArrayLike<number>): [number, number] {
  const n1 = impostor.grid - 1, cell = (g: number) => Math.min(n1, Math.max(0, Math.floor(g + 0.5)));
  const [gx, gy] = gridPoint(impostor, d);
  return [cell(gx), cell(gy)];
}

/** The 3 views the shaders blend for a unit direction, with their weights. Mirrors the vertex stage in shaders.ts. */
export function blendViews(impostor: Impostor, d: ArrayLike<number>): { cells: [number, number][]; weights: number[] } {
  const n1 = impostor.grid - 1, g = gridPoint(impostor, d);
  const base = g.map((v) => Math.min(Math.max(Math.floor(v), 0), n1 - 1));
  const [fx, fy] = g.map((v, k) => Math.min(Math.max(v - base[k], 0), 1));
  const [i, j] = base;
  return {
    cells: [[i, j], fx > fy ? [i + 1, j] : [i, j + 1], [i + 1, j + 1]],
    weights: [1 - Math.max(fx, fy), Math.abs(fx - fy), Math.min(fx, fy)],
  };
}

/** Unit direction (impostor -> camera) of view [i, j], spec §3. Mirrors frameDir in shaders.ts. */
export function viewDir(impostor: Impostor, i: number, j: number): [number, number, number] {
  const n1 = impostor.grid - 1, sgn = (x: number) => (x >= 0 ? 1 : -1);
  const ex = (i / n1) * 2 - 1, ey = (j / n1) * 2 - 1;
  let px = ex, py = ey, z = 1 - Math.abs(ex) - Math.abs(ey);
  if (impostor.layout === "hemi") { [px, py] = [(ex + ey) / 2, (ex - ey) / 2]; z = 1 - Math.abs(px) - Math.abs(py); }
  else if (z < 0) [px, py] = [(1 - Math.abs(ey)) * sgn(ex), (1 - Math.abs(ex)) * sgn(ey)];
  const len = Math.hypot(px, z, py);
  return [px / len, z / len, -py / len];
}

/** Continuous grid point (0..n-1 per axis) of a unit direction. Mirrors gridOf in shaders.ts. */
export function gridPoint(impostor: Impostor, d: ArrayLike<number>): [number, number] {
  const n = impostor.grid, sgn = (x: number) => (x >= 0 ? 1 : -1);
  let ax = d[0], ay = -d[2], az = d[1], qx: number, qy: number;
  if (impostor.layout === "hemi") {
    az = Math.max(az, 0);
    const s = Math.max(Math.abs(ax) + Math.abs(ay) + az, 1e-8);
    [qx, qy] = [(ax + ay) / s, (ax - ay) / s];
  } else {
    const s = Math.abs(ax) + Math.abs(ay) + Math.abs(az);
    [qx, qy] = [ax / s, ay / s];
    if (az < 0) [qx, qy] = [(1 - Math.abs(qy)) * sgn(qx), (1 - Math.abs(qx)) * sgn(qy)];
  }
  return [(qx * 0.5 + 0.5) * (n - 1), (qy * 0.5 + 0.5) * (n - 1)];
}

/** Strip edges of one row (0 = bottom) of one view, in cell units; null when the row is empty. */
export function stripRow(impostor: Impostor, view: number, row: number): [number, number] | null {
  const ql = (impostor.strips[view * 2] >>> (row * 4)) & 15;
  const qr = (impostor.strips[view * 2 + 1] >>> (row * 4)) & 15;
  return ql === 15 && qr === 0 ? null : [ql / 32, (qr + 17) / 32];
}
