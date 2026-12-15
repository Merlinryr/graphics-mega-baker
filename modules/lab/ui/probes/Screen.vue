<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import Switch from '../../../../src/components/atoms/switch/Switch.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import ExampleToggle from '../../../../src/components/molecules/ExampleToggle.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { useProbeSource, useProbeView, type ViewState } from './useProbeView'

const { status: bake, example } = useBaker()
const { status: source, error, shown } = useProbeSource()
const st = computed(() => shown.value?.stats)
const s = reactive<ViewState>({ lighting: 'probes', overlay: 'none', visibility: true, slice: 0.3, exposure: 1 })
const canvas = ref<HTMLCanvasElement>()
const { status } = useProbeView(canvas, shown, s)
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-circles-three-plus size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Probe volume</span>
      <span class="text-2xs">{{ source === 'baked' ? 'bake' : source === 'demo' || source === 'loading' ? 'example: thin-wall room' : '' }}</span>
      <ExampleToggle v-if="source !== 'baked'" />
      <Segmented v-model="s.lighting" label="Lighting" class="ml-auto" :options="[{ value: 'probes', label: 'probes', title: 'Sun + the DDGI volume as indirect light' }, { value: 'flat', label: 'flat', title: 'Sun + a flat sky ambient: no probes' }, { value: 'indirect', label: 'indirect', title: 'The volume alone' }]" />
      <Segmented v-model="s.overlay" label="Overlay" :options="[{ value: 'none', label: 'none' }, { value: 'probes', label: 'probes', title: 'Spheres shaded by irradiance, lines to relocated positions, red = inactive' }, { value: 'slice', label: 'slice', title: 'A horizontal slice: E/π facing up' }]" />
      <label v-if="s.overlay === 'slice'" class="flex items-center gap-2 w-28 text-2xs">height <Slider v-model="s.slice" :min="0" :max="1" :step="0.01" aria-label="Slice height" /></label>
      <label class="flex items-center gap-1.5 text-2xs" title="Chebyshev visibility test: off shows the leaks it prevents"><Switch v-model="s.visibility" aria-label="Visibility" /> visibility</label>
      <label class="flex items-center gap-2 w-28 text-2xs">exp <Slider v-model="s.exposure" :min="0.1" :max="4" :step="0.05" aria-label="Exposure" /></label>
    </div>

    <div v-if="st" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="Probes" :value="st.probes" :hint="`${st.active} active · ${st.relocated} relocated`" />
      <StatTile label="GPU" :value="`${st.gpu_ms} ms`" hint="relocation, classification and bounce passes" />
      <StatTile label="Sky oracle" :value="`${(st.oracle_sky_error * 100).toFixed(2)}%`" hint="probe above the scene vs quadrature" :tone="st.oracle_sky_error < 0.03 ? 'good' : 'bad'" />
      <StatTile label="WGSL oracle" :value="`${st.oracle_gpu_mismatches}/256`" hint="GPU samples vs CPU reference" :tone="st.oracle_gpu_mismatches ? 'bad' : 'good'" />
    </div>
    <div v-else />

    <div class="relative min-h-0">
      <canvas ref="canvas" class="block size-full" />
      <div v-if="source === 'idle'" class="absolute inset-0 grid place-items-center">
        <button class="px-3 py-1.5 rounded-md border border-border bg-muted text-xs" @click="example = true">Show example</button>
      </div>
      <p v-else-if="source === 'loading' || source === 'error' || status !== 'ready'" class="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground pointer-events-none">
        <span :class="source === 'loading' || bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-circles-three-plus'" class="size-8 opacity-60" />
        {{ source === 'error' ? error : status === 'error' ? 'Could not load this scene.' : source === 'loading' ? 'Baking the example volume…' : 'Loading…' }}
        <span class="text-2xs">DDGI probes: octahedral irradiance and depth moments, relocated, classified, sampled with Chebyshev visibility.</span>
      </p>
    </div>
  </main>
</template>
