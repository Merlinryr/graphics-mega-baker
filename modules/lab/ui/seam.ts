/**
 * Tileability check for a size² (dims 2) or size³ (dims 3) grid read through `at(x, y, z)`: mean |step| across the wrap
 * seam ÷ mean |step| inside, worst axis. A tileable grid gives ≈ 1 (its seam is one more ordinary step); a seam gives ≫ 1.
 */
export function seamRatio(size: number, dims: 2 | 3, at: (x: number, y: number, z: number) => number) {
  let worst = 0
  for (let axis = 0; axis < dims; axis++) {
    let inner = 0
    let wrap = 0
    for (let z = 0; z < (dims === 3 ? size : 1); z++) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const d = Math.abs(at(axis === 0 ? (x + 1) % size : x, axis === 1 ? (y + 1) % size : y, axis === 2 ? (z + 1) % size : z) - at(x, y, z))
          if ((axis === 0 ? x : axis === 1 ? y : z) === size - 1) wrap += d
          else inner += d
        }
      }
    }
    worst = Math.max(worst, inner ? wrap * (size - 1) / inner : wrap ? Infinity : 1)
  }
  return worst
}
