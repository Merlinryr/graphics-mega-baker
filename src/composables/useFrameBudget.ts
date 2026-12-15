import { onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { frameStats } from '../utils/frames'

/** App-wide frame intervals from rAF, in a ring; stats are published at 4 Hz so measuring never costs a re-render per frame. */
export function useFrameBudget(size = 120) {
  const ring = new Float32Array(size)
  const stats = shallowRef(frameStats([]))
  let head = 0
  let last = 0
  let shown = 0
  let raf = 0
  const tick = (t: number) => {
    if (last) ring[head++ % size] = t - last
    last = t
    if (t - shown > 250) {
      shown = t
      stats.value = frameStats(ring)
    }
    raf = requestAnimationFrame(tick)
  }
  onMounted(() => { raf = requestAnimationFrame(tick) })
  onBeforeUnmount(() => cancelAnimationFrame(raf))
  /** Intervals oldest → newest. */
  const samples = () => Array.from({ length: size }, (_, i) => ring[(head + i) % size])
  return { stats, samples }
}
