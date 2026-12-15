<script setup lang="ts">
import { computed } from 'vue'
import { bytes as fmt } from '../../utils/format'

export interface RatePoint { file: string, label: string, bytes: number, psnr: number | null }
const props = defineProps<{ points: RatePoint[], pick?: string }>()
const model = defineModel<string>()

// x bytes, y PSNR (identical = top edge); a 100×60 box with a 6-unit margin
const box = computed(() => {
  const ps = props.points
  const q = ps.map(p => p.psnr ?? Math.max(0, ...ps.map(p => p.psnr ?? 0)) + 3)
  const [b0, b1] = [Math.min(...ps.map(p => p.bytes)), Math.max(...ps.map(p => p.bytes))]
  const [q0, q1] = [Math.min(...q), Math.max(...q)]
  return ps.map((p, i) => ({ ...p, x: 6 + 88 * (p.bytes - b0) / (b1 - b0 || 1), y: 54 - 48 * (q[i] - q0) / (q1 - q0 || 1) }))
})
</script>

<template>
  <div class="flex flex-col gap-2">
    <svg viewBox="0 0 100 60" class="w-full h-32 overflow-visible">
      <polyline :points="[...box].sort((a, b) => a.bytes - b.bytes).map(p => `${p.x},${p.y}`).join(' ')" fill="none" class="stroke-border" stroke-width="1" vector-effect="non-scaling-stroke" />
      <circle
        v-for="p in box" :key="p.file" :cx="p.x" :cy="p.y" r="2.2" class="cursor-pointer"
        :class="p.file === model ? 'fill-primary' : p.file === pick ? 'fill-foreground' : 'fill-muted-foreground'"
        @click="model = p.file"
      >
        <title>{{ p.label }}</title>
      </circle>
    </svg>
    <p class="flex justify-between font-mono text-2xs text-muted-foreground"><span>bytes →</span><span>↑ PSNR</span></p>
    <button
      v-for="p in points" :key="p.file" type="button"
      class="grid grid-cols-[1fr_auto_auto] gap-3 px-2 py-1 rounded-sm text-left font-mono text-2xs hover:bg-muted"
      :class="{ 'bg-muted text-foreground': p.file === model, 'text-muted-foreground': p.file !== model }"
      @click="model = p.file"
    >
      <span class="truncate">{{ p.label }}<span v-if="p.file === pick" class="ml-1 text-foreground uppercase">pick</span></span>
      <span>{{ fmt(p.bytes) }}</span>
      <span class="w-14 text-right">{{ p.psnr === null ? 'lossless' : `${p.psnr.toFixed(1)} dB` }}</span>
    </button>
  </div>
</template>
