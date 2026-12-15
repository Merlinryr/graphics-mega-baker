<script setup lang="ts">
import { computed, ref } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { type Relief, useMeshmapsView } from './useMeshmapsView'

const { report, outUrl, run, status: bake } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const bakeView = computed(() => data.value && {
  glb: `${outUrl('meshmaps.glb')}?r=${run.value}`,
  height: `${outUrl('meshmaps.height.png')}?r=${run.value}`,
  cone: `${outUrl('meshmaps.cone.png')}?r=${run.value}`,
  range: data.value.height_range[1] - data.value.height_range[0],
})
const mode = ref<Relief>('silhouette')
const depth = ref(1)
const canvas = ref<HTMLCanvasElement>()
const { stats } = useMeshmapsView(canvas, bakeView, mode, depth)
</script>

<template>
  <main class="grid grid-rows-[2rem_1fr_1.5rem] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-cube-transparent size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Mesh maps</span>
      <template v-if="data">
        <label class="flex items-center gap-2 ml-auto w-40 text-2xs">
          <span class="shrink-0 font-mono w-16">depth ×{{ depth.toFixed(2) }}</span>
          <Slider v-model="depth" :min="0" :max="3" :step="0.05" aria-label="Relief depth" />
        </label>
        <Segmented v-model="mode" label="Relief" :options="[{ value: 'normal', label: 'normal map' }, { value: 'pom', label: 'POM', title: 'Relaxed cone stepping through the height' }, { value: 'silhouette', label: 'silhouette POM', title: 'POM bent by per-vertex curvature: bumps break the outline' }]" />
      </template>
    </div>
    <div class="relative min-h-0 overflow-hidden">
      <canvas ref="canvas" class="block size-full" />
      <p v-if="!data" class="absolute inset-0 grid place-items-center text-sm text-muted-foreground pointer-events-none">
        {{ bake === 'running' ? 'Baking…' : 'Drop a .glb (one mesh, or *_high and *_low meshes), then bake: the low mesh shows here with its maps and relief.' }}
      </p>
    </div>
    <footer class="flex items-center gap-4 px-3 border-t border-border bg-card font-mono text-2xs text-muted-foreground">
      <span class="flex items-center gap-1"><span class="i-ph-timer size-3" />{{ stats.frameMs.toFixed(1) }} ms</span>
      <span class="flex items-center gap-1"><span class="i-ph-triangle size-3" />{{ stats.tris.toLocaleString() }}</span>
      <span v-if="data">{{ data.resolution }}² · {{ data.missed }} missed texels · depth {{ (data.height_range[1] - data.height_range[0]).toPrecision(3) }} units · {{ data.gpu_ms }} ms GPU</span>
      <span class="ml-auto flex items-center gap-1"><span class="i-ph-graphics-card size-3" />{{ stats.backend }}</span>
    </footer>
  </main>
</template>
