<script setup lang="ts">
import { ref } from 'vue'
import PixelCanvas from '../../../../src/components/molecules/PixelCanvas.vue'
import type { Pixels } from '../../../../src/utils/pixels'

defineProps<{ maps: { label: string, title: string, pixels: Pixels }[] }>()
// one map at a time can be enlarged; clicking it again shrinks it
const open = ref('')
</script>

<template>
  <div class="flex flex-col gap-2 items-end">
    <button
      v-for="m in maps"
      :key="m.label"
      :title="m.title"
      class="flex flex-col gap-0.5 p-1 rounded-sm border border-border bg-card/80 backdrop-blur-sm hover:border-primary aria-pressed:border-primary"
      :aria-pressed="open === m.label"
      @click="open = open === m.label ? '' : m.label"
    >
      <PixelCanvas :pixels="m.pixels" class="block" :class="open === m.label ? 'size-64' : 'size-16'" />
      <span class="font-mono text-2xs text-muted-foreground text-left">{{ m.label }}</span>
    </button>
  </div>
</template>
