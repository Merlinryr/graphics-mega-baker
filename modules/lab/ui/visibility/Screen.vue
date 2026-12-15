<script setup lang="ts">
import { computed, ref } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { useVisibilityView } from './useVisibilityView'

const { status: bake, report } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const canvas = ref<HTMLCanvasElement>()
const { status, meta, cell, hidden, count, outside, fromCamera } = useVisibilityView(canvas)
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-eye-slash size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Visibility</span>
      <template v-if="meta">
        <label v-for="(axis, k) in ['x', 'y', 'z']" :key="axis" class="flex items-center gap-2 w-24 text-2xs" :class="k === 0 && 'ml-auto'">
          {{ axis }} <Slider v-model="cell[k]" :min="0" :max="meta.dims[k] - 1" :step="1" :aria-label="`Cell ${axis}`" />
        </label>
        <button type="button" class="px-2 py-0.5 rounded-sm border border-border text-2xs hover:bg-muted" title="Pick the cell the camera is in" @click="fromCamera">camera cell</button>
        <Segmented v-model="hidden" label="Hidden objects" :options="[{ value: 'ghost', label: 'ghost' }, { value: 'cull', label: 'cull' }]" />
      </template>
    </div>

    <div v-if="data && meta" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="This cell" :value="`${count} / ${data.objects}`" :hint="`${Math.round((1 - count / data.objects) * 100)}% of draws culled`" />
      <StatTile label="Mean visible" :value="`${Math.round(data.visible.mean * 100)}%`" :hint="`${data.cells} cells · ${data.dims.join('×')}`" />
      <StatTile label="GPU" :value="`${data.gpu_ms} ms`" :hint="`${data.rays} rays per cell`" />
      <StatTile label="Check" :value="data.check.missed ? `${data.check.missed} missed` : 'conservative'" :hint="`${data.check.renders} reference renders`" :tone="data.check.missed ? 'bad' : 'good'" />
      <StatTile label="Occluders" :value="data.occluders.triangles.toLocaleString()" :hint="`${data.occluders.objects} proxies · triangles`" />
    </div>
    <div v-else />

    <div class="relative min-h-0">
      <canvas ref="canvas" class="block size-full" />
      <p v-if="!data" class="absolute inset-0 grid place-content-center justify-items-center gap-2 text-sm text-muted-foreground">
        <span :class="bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-eye-slash'" class="size-8 opacity-60" />
        {{ bake === 'running' ? 'Tracing cells…' : 'Drop a glTF scene, then bake.' }}
        <span class="text-2xs">Each cell gets the set of objects any camera inside it can see.</span>
      </p>
      <p v-else-if="outside" class="absolute top-2 left-3 text-2xs text-muted-foreground">The camera is outside the grid: no set was baked there, a runtime draws everything.</p>
      <p v-else-if="status === 'error'" class="absolute top-2 left-3 text-destructive">Viewport failed to start.</p>
    </div>
  </main>
</template>
