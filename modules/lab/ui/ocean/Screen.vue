<script setup lang="ts">
import { computed, ref } from 'vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { type OceanMode, type OceanReport, useOceanView } from './useOceanView'

const { status: bake, report, run, outUrl } = useBaker()
const data = computed(() => report.value?.data as (OceanReport & Record<string, any>) | undefined)
const mode = ref<OceanMode>('shaded')
const canvas = ref<HTMLCanvasElement>()
const { status } = useOceanView(canvas, data, f => `${outUrl(f)}?r=${run.value}`, mode)
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-waves size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">FFT ocean</span>
      <Segmented v-if="data" v-model="mode" class="ml-auto" label="View" :options="[{ value: 'shaded', label: 'shaded' }, { value: 'normal', label: 'normals' }, { value: 'wire', label: 'wireframe' }]" />
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="Tile" :value="`${data.size}² · ${data.patch} m`" :hint="data.frames > 1 ? `${data.frames} frames / ${data.period} s loop` : `t = ${data.time} s`" />
      <StatTile label="Hs" :value="`${data.hs} m`" hint="significant wave height, 4σ" />
      <StatTile label="Energy" :value="`${data.energy_ratio}×`" hint="vs Phillips expectation (one random draw)" />
      <StatTile label="Seam" :value="data.seam_ratio" hint="wrap step ÷ inner step, 1 = seamless" :tone="data.seam_ratio < 1.5 ? 'good' : 'bad'" />
      <StatTile label="Folded" :value="`${(data.folded * 100).toFixed(1)}%`" hint="Jacobian < 0: foam" />
    </div>
    <div v-else />

    <div class="relative min-h-0">
      <canvas v-show="data" ref="canvas" class="absolute inset-0 size-full" />
      <p v-if="status === 'error'" class="absolute top-2 left-3 text-destructive">Preview failed; see the console.</p>
      <p v-if="!data" class="grid place-content-center justify-items-center gap-2 h-full text-sm text-muted-foreground">
        <span :class="bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-waves'" class="size-8 opacity-60" />
        {{ bake === 'running' ? 'Running the FFTs…' : 'No input needed: bake a tile (Live bakes on open).' }}
        <span class="text-2xs">Tessendorf's Phillips spectrum, inverse FFT on the GPU, tiled 3 × 3.</span>
      </p>
    </div>
  </main>
</template>
