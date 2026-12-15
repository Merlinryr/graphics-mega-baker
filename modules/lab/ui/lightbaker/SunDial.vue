<script setup lang="ts">
import { computed } from 'vue'

// Top-down sun gizmo: angle = azimuth, distance from the rim = elevation (centre is noon). x right, z down.
const props = defineProps<{ disabled?: boolean }>()
const az = defineModel<number>('azimuth', { required: true })
const el = defineModel<number>('elevation', { required: true })
const R = 44
const dot = computed(() => {
  const r = (1 - el.value / 90) * R
  return { x: 50 + r * Math.cos((az.value * Math.PI) / 180), y: 50 + r * Math.sin((az.value * Math.PI) / 180) }
})

function drag(e: PointerEvent) {
  if (!e.buttons || props.disabled) return
  const box = (e.currentTarget as SVGElement).getBoundingClientRect()
  const x = ((e.clientX - box.left) / box.width) * 100 - 50
  const y = ((e.clientY - box.top) / box.height) * 100 - 50
  az.value = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360)
  el.value = Math.round(Math.max(-10, Math.min(90, 90 * (1 - Math.hypot(x, y) / R))))
}
</script>

<template>
  <div class="flex flex-col items-center gap-1 p-2 rounded-md border border-border bg-card/90 select-none">
    <svg viewBox="0 0 100 100" class="size-24 cursor-crosshair touch-none" role="slider" aria-label="Sun direction" :aria-valuetext="`azimuth ${az}°, elevation ${el}°`" @pointerdown="drag($event); ($event.currentTarget as Element).setPointerCapture($event.pointerId)" @pointermove="drag">
      <circle cx="50" cy="50" :r="R" class="fill-none stroke-border" />
      <circle cx="50" cy="50" :r="R / 2" class="fill-none stroke-border" stroke-dasharray="2 2" />
      <line x1="50" y1="6" x2="50" y2="94" class="stroke-border" />
      <line x1="6" y1="50" x2="94" y2="50" class="stroke-border" />
      <line x1="50" y1="50" :x2="dot.x" :y2="dot.y" class="stroke-primary" />
      <circle :cx="dot.x" :cy="dot.y" r="5" class="fill-primary" />
    </svg>
    <span class="font-mono text-2xs text-muted-foreground">az {{ az }}° · el {{ el }}°</span>
  </div>
</template>
