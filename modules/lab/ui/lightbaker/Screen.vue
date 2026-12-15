<script setup lang="ts">
import { convertFileSrc } from '@tauri-apps/api/core'
import { computed, ref } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import Switch from '../../../../src/components/atoms/switch/Switch.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import SunDial from './SunDial.vue'
import { type LightView, type LivePreview, useLightEditor } from './useLightEditor'

const { status: bake, report, partial, run, outUrl, input, options, busy } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const fresh = (f?: string) => f && `${outUrl(f)}?r=${run.value}`
// before a bake the editor shows the source scene; after, the baked GLB with its lightmap UVs
// 'glb' shows the shipped lit file exactly as any viewer would, with no editor shading
const glb = computed(() => (view.value === 'glb' && fresh(data.value?.lit)) || fresh(data.value?.glb) || (input.value ? convertFileSrc(input.value) : ''))
const files = computed(() => data.value && { lightmap: fresh(data.value.lightmap), probes: fresh(data.value.probes), res: data.value.resolution, dims: data.value.probe_dims, bounds: data.value.bounds })
const view = ref<LightView>('lit')
const probeCount = computed(() => (data.value?.probe_dims as number[] | undefined)?.reduce((a, b) => a * b, 1) ?? 0)
const live = computed(() => partial.value as LivePreview | undefined)
const wipe = ref(0.5)
const exposure = ref(1)
const showProbes = ref(true)
const canvas = ref<HTMLCanvasElement>()
const { status, stats } = useLightEditor(canvas, glb, files, options, view, exposure, showProbes, live, wipe)
const drag = (e: PointerEvent) => { if (e.buttons) wipe.value = Math.min(1, Math.max(0, e.offsetX / (e.currentTarget as HTMLElement).clientWidth)) }

const sun = (k: 'sun_azimuth' | 'sun_elevation') => computed({
  get: () => options.value[k] as number,
  set: (v) => { options.value = { ...options.value, [k]: v } },
})
const azimuth = sun('sun_azimuth')
const elevation = sun('sun_elevation')
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr_1.5rem] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-lightbulb-filament size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Light baker</span>
      <label class="flex items-center gap-2 ml-auto w-40 text-2xs">
        <span class="shrink-0 font-mono w-16">exp {{ exposure.toFixed(2) }}</span>
        <Slider v-model="exposure" :min="0.1" :max="4" :step="0.05" aria-label="Exposure" />
      </label>
      <label class="flex items-center gap-1.5 text-2xs"><Switch v-model="showProbes" aria-label="Show probes" /> probes<template v-if="probeCount > 512"> (512 of {{ probeCount }})</template></label>
      <Segmented v-model="view" label="View" :options="[{ value: 'lit', label: 'lit' }, { value: 'irradiance', label: 'irradiance' }, { value: 'flat', label: 'L0', title: 'SH L0 only: what you lose without the directional L1 band' }, { value: 'compare', label: 'L0 | SH', title: 'Drag the line: flat L0 on the left, directional SH (through the normal map) on the right' }, { value: 'uv2', label: 'uv2', title: 'Lightmap UVs and texel density (checker = 4 texels)' }, { value: 'glb', label: 'shipped', title: 'lightbaker.lit.glb as any glTF viewer shows it: lighting baked into base colour, unlit material' }]" />
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="Lightmap" :value="`${data.resolution}²`" :hint="`${data.covered.toLocaleString()} texels · UV2 ${data.uv}`" />
      <StatTile label="Scene" :value="data.triangles.toLocaleString()" :hint="`triangles · ${data.bvh_nodes.toLocaleString()} BVH nodes`" />
      <StatTile label="GPU" :value="`${data.gpu_ms} ms`" :hint="`${options.samples} rays per texel/probe`" />
      <StatTile label="Ray oracle" :value="`${data.oracle_ray_mismatches}/256`" hint="GPU vs CPU BVH hits" :tone="data.oracle_ray_mismatches ? 'bad' : 'good'" />
      <StatTile label="Sky oracle" :value="`${(data.oracle_sky_error * 100).toFixed(2)}%`" hint="irradiance vs quadrature" :tone="data.oracle_sky_error < 0.03 ? 'good' : 'bad'" />
    </div>
    <div v-else />

    <div class="relative min-h-0">
      <canvas ref="canvas" class="block size-full" />
      <SunDial v-model:azimuth="azimuth" v-model:elevation="elevation" :disabled="busy" class="absolute left-3 bottom-3" />
      <p v-if="status !== 'ready'" class="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground pointer-events-none">
        <span :class="status === 'loading' || bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-lightbulb-filament'" class="size-8 opacity-60" />
        <template v-if="status === 'error'">Could not load this scene.</template>
        <template v-else-if="!input">Drop a .glb scene. Drag the sun, then bake.</template>
        <template v-else>Loading…</template>
        <span class="text-2xs">GPU path-traced SH L1 lightmaps and SH L2 probes, checked against two oracles every bake.</span>
      </p>
      <span v-if="!data && status === 'ready'" class="absolute top-2 left-3 font-mono text-2xs text-muted-foreground">
        <template v-if="live">live · {{ live.samples }} / {{ live.total }} rays per texel{{ live.uv < 0 ? ' · generated UVs: preview after the bake' : '' }}</template>
        <template v-else>source scene · not baked yet{{ bake === 'running' ? ' · baking…' : '' }}</template>
      </span>
      <div v-if="data && view === 'compare'" class="absolute inset-0 cursor-ew-resize" @pointerdown="drag" @pointermove="drag">
        <div class="absolute inset-y-0 w-px bg-primary pointer-events-none" :style="{ left: `${wipe * 100}%` }" />
        <span class="absolute top-2 font-mono text-2xs text-muted-foreground pointer-events-none" :style="{ left: `calc(${wipe * 100}% - 4.5rem)` }">L0 flat</span>
        <span class="absolute top-2 font-mono text-2xs text-primary pointer-events-none" :style="{ left: `calc(${wipe * 100}% + 0.5rem)` }">SH directional</span>
      </div>
    </div>

    <footer class="flex items-center gap-4 px-3 border-t border-border bg-card font-mono text-2xs text-muted-foreground">
      <span class="flex items-center gap-1"><span class="i-ph-timer size-3" />{{ stats.frameMs.toFixed(1) }} ms</span>
      <span class="flex items-center gap-1"><span class="i-ph-triangle size-3" />{{ stats.tris.toLocaleString() }}</span>
      <span>orbit · pan · zoom with the mouse</span>
      <span class="ml-auto flex items-center gap-1"><span class="i-ph-graphics-card size-3" />{{ stats.backend }}</span>
    </footer>
  </main>
</template>
