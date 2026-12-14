<script setup lang="ts">
import { ref, toRef } from 'vue'
import { useViewport } from '../../composables/useViewport'

const props = defineProps<{ url: string, dragging: boolean }>()
const canvas = ref<HTMLCanvasElement>()
const { status, stats } = useViewport(canvas, toRef(props, 'url'))
</script>

<template>
  <main class="relative min-w-0 min-h-0" :class="dragging && 'outline-2 outline-ring -outline-offset-2'">
    <canvas ref="canvas" class="block size-full" />
    <p class="absolute top-2 right-3 text-xs font-mono text-muted-foreground pointer-events-none">
      {{ stats.frameMs.toFixed(1) }} ms · {{ stats.frameMs ? Math.round(1000 / stats.frameMs) : 0 }} fps · cpu {{ stats.cpuMs.toFixed(1) }} ms · {{ stats.tris.toLocaleString() }} tris · {{ stats.backend }}
    </p>
    <p v-if="status !== 'ready'" class="absolute inset-0 grid place-items-center text-sm pointer-events-none" :class="status === 'error' ? 'text-destructive' : 'text-muted-foreground'">
      {{ { empty: 'Drop a .glb or .gltf to preview it', loading: 'Loading…', error: 'Could not load this model' }[status] }}
    </p>
  </main>
</template>
