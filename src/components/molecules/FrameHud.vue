<script setup lang="ts">
import { ref, watch } from 'vue'
import tokens from '../../../docs/design-rules/tokens.json'
import { useFrameBudget } from '../../composables/useFrameBudget'
import { BUDGET_MS } from '../../utils/frames'

const W = 120
const H = 20
const MAX_MS = 33.3
const { stats, samples } = useFrameBudget(W)
const canvas = ref<HTMLCanvasElement>()

watch(stats, () => {
  const g = canvas.value?.getContext('2d')
  if (!g) return
  g.clearRect(0, 0, W, H)
  const y = (ms: number) => H - Math.min(1, ms / MAX_MS) * H
  samples().forEach((ms, x) => {
    g.fillStyle = ms > BUDGET_MS * 1.5 ? tokens.colors.destructive : tokens.colors['muted-foreground']
    g.fillRect(x, y(ms), 1, H - y(ms))
  })
  g.fillStyle = tokens.colors.primary
  g.fillRect(0, Math.round(y(BUDGET_MS)), W, 1)
})
</script>

<template>
  <div class="flex items-center gap-2 px-2 whitespace-nowrap font-mono text-2xs text-muted-foreground" :title="`App frame intervals, last ${W} frames. Orange line: the 8.33 ms budget of 120 Hz. Red bars: missed vsyncs.`">
    <canvas ref="canvas" :width="W" :height="H" class="h-5 w-30" />
    <span class="w-16 text-right" :class="stats.p95 <= BUDGET_MS * 1.1 ? 'text-primary' : 'text-foreground'">p95 {{ stats.p95.toFixed(1) }}</span>
    <span class="w-10">{{ stats.hz }} Hz</span>
    <span class="w-12" :class="{ 'text-destructive': stats.drops }">{{ stats.drops }} drop</span>
  </div>
</template>
