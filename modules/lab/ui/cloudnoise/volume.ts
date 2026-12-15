import { seamRatio } from '../seam'

/** Slices of a size³ volume laid out in a cols × rows atlas, as square as powers of two allow (128³ → 16 × 8 of 128²). */
export function atlas(size: number) {
  const cols = 2 ** Math.ceil(Math.log2(size) / 2)
  return { cols, rows: Math.ceil(size / cols), width: cols * size, height: Math.ceil(size / cols) * size }
}

/** Byte offset of voxel (x, y, z), channel c, in the RGBA8 atlas. */
export function voxel(size: number, cols: number, x: number, y: number, z: number, c: number) {
  return (((Math.floor(z / cols) * size + y) * cols + z % cols) * size + x) * 4 + c
}

/** Seam ratio (see seamRatio) and min/max of channel c, read from the atlas bytes. ~150 ms at 128³. */
export function check(bytes: Uint8Array | Uint8ClampedArray, size: number, c: number) {
  const { cols } = atlas(size)
  let [lo, hi] = [255, 0]
  for (let i = c; i < bytes.length; i += 4) {
    lo = Math.min(lo, bytes[i])
    hi = Math.max(hi, bytes[i])
  }
  return { lo, hi, seam: seamRatio(size, 3, (x, y, z) => bytes[voxel(size, cols, x, y, z, c)]) }
}
