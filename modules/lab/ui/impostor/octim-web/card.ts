// Vendored 1:1 from octim-baker web/src/card.ts @5382afa (https://github.com/Merlinryr/octim-baker). Keep in sync; don't edit here.
/** Strip card (spec §7): 8 strips x 4 vertices of (side, 2 * row + top), 16 triangles. */
export const cardVertices = new Float32Array(
  Array.from({ length: 8 }, (_, row) => [0, 2 * row, 1, 2 * row, 1, 2 * row + 1, 0, 2 * row + 1]).flat(),
);
export const cardIndices = new Uint16Array(
  Array.from({ length: 8 }, (_, row) => [0, 1, 2, 0, 2, 3].map((v) => v + 4 * row)).flat(),
);

export interface DrawParams {
  /** Column-major view-projection matrix. */
  viewProj: Float32Array;
  cameraPosition: ArrayLike<number>;
  /** Direction towards the light, world space. Default (0.4, 1, 0.3). */
  lightDir?: ArrayLike<number>;
  /** FLAG_BLEND | FLAG_STRIPS | FLAG_PARALLAX (default all). */
  flags?: number;
}

/** One instance per impostor: capture-center world position (x, y, z) and uniform scale. */
export function instanceData(positions: ArrayLike<number>[], scale = 1): Float32Array {
  return new Float32Array(positions.flatMap((p) => [p[0], p[1], p[2], scale]));
}
