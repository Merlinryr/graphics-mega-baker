<script setup lang="ts">
import { computed, ref } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import ExampleToggle from '../../../../src/components/molecules/ExampleToggle.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import type { Entry } from './cluster'
import { type Source, useMeshletView } from './useMeshletView'

const { report, outUrl, run, example } = useBaker()
const source = computed<Source>(() => report.value?.data.primitives
  ? { bin: `${outUrl('meshlets.bin')}?r=${run.value}`, entries: report.value.data.primitives as Entry[] }
  : example.value ? 'example' : undefined)
const canvas = ref<HTMLCanvasElement>()
const { s, status, error, stats } = useMeshletView(canvas, source)
const n = (v: number) => v.toLocaleString()
</script>

<template>
  <main class="grid grid-rows-[2rem_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-graph size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Meshlets</span>
      <span class="text-2xs">{{ report?.data.primitives ? `bake #${run}` : example ? 'example: torus knot' : '' }}</span>
      <ExampleToggle v-if="!report?.data.primitives" />
      <Segmented v-model="s.color" label="Colour" :options="[{ value: 'meshlet', label: 'meshlets' }, { value: 'level', label: 'LOD level' }]" class="ml-auto" />
    </div>
    <div class="relative min-h-0">
      <canvas ref="canvas" class="absolute inset-0 size-full touch-none" />
      <div v-if="status === 'idle'" class="absolute inset-0 grid place-items-center">
        <button class="px-3 py-1.5 rounded-md border border-border bg-muted text-xs" @click="example = true">Show example</button>
      </div>
      <aside v-if="status !== 'idle'" class="absolute top-2 left-2 w-56 flex flex-col gap-2 p-2.5 rounded-md bg-black/65 text-xs">
        <label class="flex flex-col gap-1">error threshold · {{ s.pixels }} px
          <Slider v-model="s.pixels" :min="0.25" :max="32" :step="0.25" aria-label="Screen-space error threshold" />
        </label>
        <Segmented v-model="s.cull" label="Cull camera" :options="[{ value: 'live', label: 'live' }, { value: 'frozen', label: 'frozen', title: 'Detach the cull camera, orbit to see culled clusters in red' }]" />
        <pre v-if="status === 'ready'" class="font-mono text-2xs text-muted-foreground">cut      {{ n(stats.clusters) }} clusters
         {{ n(stats.triangles) }} tris
culled   {{ n(stats.frustum) }} frustum
         {{ n(stats.cone) }} cone
source   {{ n(stats.source) }} tris
DAG      {{ n(stats.dag) }} tris, {{ stats.levels }} levels</pre>
        <p v-else class="text-2xs text-muted-foreground">{{ status === 'error' ? error : 'building clusters…' }}</p>
      </aside>
    </div>
  </main>
</template>
