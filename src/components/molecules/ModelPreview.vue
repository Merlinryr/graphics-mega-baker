<script setup lang="ts">
import { ref, toRef } from 'vue'
import { useViewport } from '../../composables/useViewport'

const props = defineProps<{ url: string }>()
const canvas = ref<HTMLCanvasElement>()
const { status, stats } = useViewport(canvas, toRef(props, 'url'))
</script>

<template>
  <div class="relative">
    <canvas ref="canvas" class="block size-full" />
    <span v-if="status === 'loading'" class="absolute inset-0 m-auto i-ph-circle-notch animate-spin size-6 text-muted-foreground" />
    <span v-else-if="status === 'error'" class="absolute inset-0 m-auto i-ph-warning-circle size-6 text-destructive" />
    <span v-else-if="status === 'ready'" class="absolute left-1 bottom-1 px-1 rounded-sm bg-card/80 font-mono text-2xs text-muted-foreground">{{ stats.tris.toLocaleString() }} tris</span>
  </div>
</template>
