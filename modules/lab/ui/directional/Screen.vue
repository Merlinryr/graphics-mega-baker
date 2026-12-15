<script setup lang="ts">
import { computed, ref } from 'vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import SunDial from '../lightbaker/SunDial.vue'
import GeometryPanel from './GeometryPanel.vue'
import TexturePanels from './TexturePanels.vue'
import { useDirectionalSource } from './useDirectionalSource'
import { type Layout, type Probe, type Side, useDirectionalView } from './useDirectionalView'

const { status: bake, report, input, pickInput, progress } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const { stats, glb, failed, values, maps } = useDirectionalSource()

const layout = ref<Layout>('wipe')
const a = ref<Side>('source')
const b = ref<Side>('sh2')
const probe = ref<Probe>('light')
const azimuth = ref(40)
const elevation = ref(35)
const wipe = ref(0.5)
const showMaps = ref(true)
const deg = Math.PI / 180
const state = computed(() => ({
  layout: layout.value, a: a.value, b: b.value, probe: probe.value, space: data.value?.space ?? 'object', wipe: wipe.value,
  light: [Math.cos(elevation.value * deg) * Math.cos(azimuth.value * deg), Math.sin(elevation.value * deg), Math.cos(elevation.value * deg) * Math.sin(azimuth.value * deg)],
}))
const canvas = ref<HTMLCanvasElement>()
const { status, stats: frame } = useDirectionalView(canvas, glb, values, state)

const sides: { value: Side, label: string, title: string }[] = [
  { value: 'source', label: 'source', title: 'Same lighting, nothing baked: the before' },
  { value: 'axis6', label: 'axis 6', title: '6 cone means read as an ambient cube: 6 floats' },
  { value: 'sh1', label: 'SH L1', title: 'SH L0–L1: 4 floats' },
  { value: 'sh2', label: 'SH L2', title: 'SH L0–L2: 9 floats' },
]
const name = (s: Side) => sides.find(x => x.value === s)!.label
const err = (k: string) => data.value?.errors[k] as { mean: number, rmse: number, max: number } | undefined
const pair = computed(() => a.value === b.value ? undefined : err(`${a.value}_vs_${b.value}`) ?? err(`${b.value}_vs_${a.value}`))
const fmt = (e?: { mean: number, rmse: number, max: number }) => e ? `RMSE ${e.rmse} · max ${e.max}` : ''

const view = ref<HTMLElement>()
function drag(e: PointerEvent) {
  if (!e.buttons) return
  const r = view.value!.getBoundingClientRect()
  wipe.value = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
}
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr_1.5rem] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground overflow-x-auto">
      <span class="i-ph-compass size-4 shrink-0" />
      <span class="text-2xs font-medium uppercase tracking-wider">Directional</span>
      <Segmented v-model="layout" label="Layout" :options="[{ value: 'single', label: 'single' }, { value: 'wipe', label: 'wipe' }, { value: 'difference', label: 'diff', title: '|A − B| × 4' }]" class="ml-auto" />
      <span class="font-mono text-2xs">A</span>
      <Segmented v-model="a" label="Side A" :options="sides" />
      <template v-if="layout !== 'single'">
        <span class="font-mono text-2xs">B</span>
        <Segmented v-model="b" label="Side B" :options="sides" />
      </template>
      <Segmented v-model="probe" label="Read toward" :options="[{ value: 'light', label: 'light', title: 'f toward the light × n·l' }, { value: 'normal', label: 'normal', title: 'f toward the vertex normal' }]" />
      <button v-if="maps.length" class="flex items-center gap-1 font-mono text-2xs hover:text-foreground" :aria-pressed="showMaps" title="Show the baked textures" @click="showMaps = !showMaps">
        <span class="i-ph-squares-four size-3.5" />maps
      </button>
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile v-for="s in [a, b].filter((x, i) => x !== 'source' && (i === 0 || layout !== 'single'))" :key="s" :label="name(s)" :value="err(s)!.mean" :hint="`mean |error| vs rays · ${fmt(err(s))}`" />
      <StatTile v-if="pair && layout !== 'single'" :label="`${name(a)} vs ${name(b)}`" :value="pair.mean" :hint="`mean |A − B| · ${fmt(pair)}`" />
      <StatTile label="Rays" :value="data.ray_queries.toLocaleString()" :hint="`${data.rays} + ${data.tests} test per ${data.output === 'texture' ? 'texel' : 'vertex'} · ${data.gpu_ms} ms GPU`" />
      <StatTile label="Open oracle" :value="data.oracle_open_error" hint="|f − reference| at an unoccluded point" :tone="data.oracle_open_error < 0.02 ? 'good' : 'bad'" />
    </div>
    <div v-else />

    <div class="grid grid-cols-[15rem_1fr] min-h-0">
      <aside class="border-r border-border overflow-y-auto">
        <GeometryPanel :stats="stats" :failed="failed" />
      </aside>
      <div ref="view" class="relative min-h-0 overflow-hidden">
        <canvas ref="canvas" class="block size-full" />
        <template v-if="values && layout === 'wipe'">
          <div class="absolute inset-y-0 w-px bg-primary cursor-ew-resize touch-none after:absolute after:inset-y-0 after:-inset-x-2 after:content-['']" :style="{ left: `${wipe * 100}%` }" @pointerdown="(e) => (e.target as HTMLElement).setPointerCapture(e.pointerId)" @pointermove="drag" />
          <span class="absolute top-2 px-1.5 rounded-sm bg-card/80 font-mono text-2xs -translate-x-full -ml-2" :style="{ left: `${wipe * 100}%` }">A · {{ name(a) }}</span>
          <span class="absolute top-2 px-1.5 rounded-sm bg-card/80 font-mono text-2xs ml-2" :style="{ left: `${wipe * 100}%` }">B · {{ name(b) }}</span>
        </template>
        <span v-else-if="values && layout === 'single'" class="absolute top-2 left-3 px-1.5 rounded-sm bg-card/80 font-mono text-2xs">{{ name(a) }}</span>
        <span v-else-if="values" class="absolute top-2 left-3 px-1.5 rounded-sm bg-card/80 font-mono text-2xs">|{{ name(a) }} − {{ name(b) }}| × 4</span>
        <TexturePanels v-if="showMaps && maps.length" :maps="maps" class="absolute top-2 right-3 max-h-[calc(100%-1rem)] overflow-y-auto" />
        <SunDial v-if="probe === 'light' && glb" v-model:azimuth="azimuth" v-model:elevation="elevation" class="absolute left-3 bottom-3" />
        <span v-if="values && values.rays < values.total" class="absolute bottom-3 right-3 px-1.5 rounded-sm bg-card/80 font-mono text-2xs text-muted-foreground">refining · {{ values.rays }} / {{ values.total }} rays</span>
        <span v-else-if="bake === 'running'" class="absolute bottom-3 right-3 px-1.5 rounded-sm bg-card/80 font-mono text-2xs text-muted-foreground">baking · {{ Math.round(progress * 100) }}%</span>

        <button v-if="!input" class="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground hover:text-foreground" @click="pickInput()">
          <span class="i-ph-upload-simple size-8 opacity-60" />
          Drop a .glb, .gltf or .ply here, or click to browse.
          <span class="text-2xs">Per-vertex or per-texel directional visibility or thickness, stored as Axis 6 and SH, compared against the rays.</span>
        </button>
        <p v-else-if="status !== 'ready'" class="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground pointer-events-none">
          <span :class="status === 'loading' ? 'i-ph-circle-notch animate-spin' : 'i-ph-warning'" class="size-8 opacity-60" />
          {{ status === 'error' || failed ? 'Could not load this mesh.' : 'Loading…' }}
        </p>
      </div>
    </div>

    <footer class="flex items-center gap-4 px-3 border-t border-border bg-card font-mono text-2xs text-muted-foreground">
      <span class="flex items-center gap-1"><span class="i-ph-timer size-3" />{{ frame.frameMs.toFixed(1) }} ms</span>
      <span class="flex items-center gap-1"><span class="i-ph-triangle size-3" />{{ frame.tris.toLocaleString() }}</span>
      <span v-if="data">{{ data.output }} · {{ data.quantity }} · {{ data.space }} space · max distance {{ data.max_distance }}</span>
      <span class="ml-auto flex items-center gap-1"><span class="i-ph-graphics-card size-3" />{{ frame.backend }}</span>
    </footer>
  </main>
</template>
