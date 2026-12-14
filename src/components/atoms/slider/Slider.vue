<script setup lang="ts">
import { SliderRange, SliderRoot, SliderThumb, SliderTrack } from 'reka-ui'

defineProps<{ min: number, max: number, step?: number, disabled?: boolean }>()
const model = defineModel<number>({ required: true })
</script>

<template>
  <SliderRoot
    :model-value="[model]"
    :min="min"
    :max="max"
    :step="step ?? 1"
    :disabled="disabled"
    class="relative flex h-4 w-full touch-none select-none items-center"
    @update:model-value="model = $event?.[0] ?? model"
  >
    <SliderTrack class="relative h-1 w-full grow overflow-hidden rounded-full bg-muted">
      <SliderRange class="absolute h-full bg-primary" />
    </SliderTrack>
    <SliderThumb class="block size-3.5 rounded-full border border-primary bg-background shadow-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
  </SliderRoot>
</template>
