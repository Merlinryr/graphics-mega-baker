<script setup lang="ts">
import { computed } from 'vue'
import { bytes } from '../../utils/format'

/** Before/after bytes on a shared `scale` (the largest value in the set), so rows compare at a glance. */
const props = defineProps<{ before: number, after?: number, scale: number }>()
const pct = (v = 0) => `${Math.max(0.5, (v / (props.scale || 1)) * 100)}%`
const grew = computed(() => (props.after ?? 0) > props.before)
</script>

<template>
  <div class="flex flex-col gap-px min-w-0" :title="`${bytes(before)} → ${bytes(after)}`">
    <span class="h-1.5 rounded-full bg-muted-foreground/40" :style="{ width: pct(before) }" />
    <span v-if="after != null" class="h-1.5 rounded-full" :class="grew ? 'bg-destructive' : 'bg-primary'" :style="{ width: pct(after) }" />
  </div>
</template>
