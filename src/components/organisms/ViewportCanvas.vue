<script setup lang="ts">
import { computed, ref } from 'vue'
import { useModel } from '../../composables/useModel'
import { useViewport } from '../../composables/useViewport'

defineProps<{ dragging: boolean }>()
const canvas = ref<HTMLCanvasElement>()
const { path, edited, url } = useModel()
const { status, stats } = useViewport(canvas, url)
const file = computed(() => path.value.split(/[\\/]/).pop())
</script>

<template>
  <main class="grid grid-rows-[2rem_1fr_1.5rem] min-w-0 min-h-0">
    <div class="flex items-center gap-2 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-cube-focus size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Viewport</span>
      <span v-if="file" class="ml-2 font-mono text-foreground truncate" :title="path">{{ file }}</span>
      <span v-if="edited" class="px-1.5 rounded-sm border border-primary font-mono text-2xs text-primary">scripted</span>
    </div>
    <div class="relative min-h-0" :class="dragging && 'outline-2 outline-ring -outline-offset-2'">
      <canvas ref="canvas" class="block size-full" />
      <p v-if="status !== 'ready'" class="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm pointer-events-none" :class="status === 'error' ? 'text-destructive' : 'text-muted-foreground'">
        <span :class="{ empty: 'i-ph-download-simple', loading: 'i-ph-circle-notch animate-spin', error: 'i-ph-warning-circle' }[status]" class="size-8 opacity-60" />
        {{ { empty: 'Drop a .glb or .gltf to preview it', loading: 'Loading…', error: 'Could not load this model' }[status] }}
      </p>
    </div>
    <footer class="flex items-center gap-4 px-3 border-t border-border bg-card font-mono text-2xs text-muted-foreground">
      <span class="flex items-center gap-1"><span class="i-ph-timer size-3" />{{ stats.frameMs.toFixed(1) }} ms</span>
      <span>{{ stats.frameMs ? Math.round(1000 / stats.frameMs) : 0 }} fps</span>
      <span class="flex items-center gap-1"><span class="i-ph-cpu size-3" />{{ stats.cpuMs.toFixed(1) }} ms</span>
      <span class="flex items-center gap-1"><span class="i-ph-triangle size-3" />{{ stats.tris.toLocaleString() }}</span>
      <span class="ml-auto flex items-center gap-1"><span class="i-ph-graphics-card size-3" />{{ stats.backend }}</span>
    </footer>
  </main>
</template>
