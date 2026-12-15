<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import Switch from '../../../../src/components/atoms/switch/Switch.vue'
import PixelCanvas from '../../../../src/components/molecules/PixelCanvas.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { useGpuView } from '../../../../src/composables/useGpuView'
import { type Pixels, planes, urlPixels } from '../../../../src/utils/pixels'
import { spectrum } from './vnc'

// a = (mode, zoom, threshold, -): ranks, threshold (the dot pattern at that density), or a dithered gradient
const FS = /* wgsl */`
@fragment fn fs(v: V) -> @location(0) vec4f {
  let k = min(u.res.x, u.res.y) / 3.0 * u.a.y; // 3×3 tiles at zoom 1, seams would show here first
  let p = (v.pos.xy - u.res * 0.5) / k + 1.5;
  let r = textureLoad(t, vec2i(fract(p) * u.tex), 0).r;
  let edge = any(fract(p) < vec2f(1.0 / k));
  var c = r;
  if (u.a.x > 1.5) { c = step(r, fract(p.x / 3.0)); }
  else if (u.a.x > 0.5) { c = step(r, u.a.z); }
  return vec4f(mix(vec3f(c), primary, select(0.0, 0.35, edge && u.a.w > 0.5)), 1.0);
}`

const { status: bake, report, run, outUrl } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const url = computed(() => data.value && `${outUrl(data.value.png)}?r=${run.value}`)
const mode = ref(1)
const zoom = ref(1)
const threshold = ref(0.25)
const seams = ref(false)
const canvas = ref<HTMLCanvasElement>()
const { status, error } = useGpuView(canvas, FS, url, () => [mode.value, zoom.value, threshold.value, +seams.value])

const spec = shallowRef<Pixels>()
watch(url, async (u) => {
  spec.value = undefined
  if (!u) return
  const p = await urlPixels(u)
  const n = p.width
  const { image } = spectrum(Float32Array.from({ length: n * n }, (_, i) => p.data[i * 4] / 255), n)
  spec.value = planes(n, n, image)
}, { immediate: true })
const curve = computed(() => {
  const r: number[] = data.value?.radial ?? []
  const max = Math.max(...r.slice(1), 1e-6)
  return r.map((v, i) => `${(i / (r.length - 1)) * 100},${40 - (v / max) * 38}`).join(' ')
})
const wheel = (e: WheelEvent) => { zoom.value = Math.min(16, Math.max(0.25, zoom.value * (e.deltaY < 0 ? 1.15 : 1 / 1.15))) }
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-dots-nine size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Blue noise</span>
      <template v-if="data">
        <label v-if="mode === 1" class="flex items-center gap-2 ml-auto w-44 text-2xs">
          <span class="shrink-0 font-mono w-14">{{ Math.round(threshold * 100) }}% on</span>
          <Slider v-model="threshold" :min="0" :max="1" :step="0.005" aria-label="Threshold" />
        </label>
        <label class="flex items-center gap-1.5 text-2xs" :class="mode !== 1 && 'ml-auto'">
          <Switch v-model="seams" aria-label="Show tile seams" /> seams
        </label>
        <Segmented v-model="mode" label="View" :options="[{ value: 0, label: 'ranks' }, { value: 1, label: 'threshold' }, { value: 2, label: 'dither' }]" />
      </template>
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="Tile" :value="`${data.size}²`" :hint="data.frames > 1 ? `${data.frames} temporal frames` : 'single frame'" />
      <StatTile label="Ranked in" :value="`${data.ms} ms`" hint="CPU, sliced per frame" />
      <StatTile label="Low / high band" :value="data.low_high_ratio" hint="lower is bluer; white noise ≈ 1" :tone="data.low_high_ratio < 0.5 ? 'good' : 'bad'" />
    </div>
    <div v-else />

    <div v-show="data" class="grid grid-cols-[1fr_14rem] min-h-0">
      <div class="relative min-h-0" @wheel.prevent="wheel" @dblclick="zoom = 1">
        <canvas ref="canvas" class="absolute inset-0 size-full [image-rendering:pixelated]" />
        <p v-if="status === 'error'" class="absolute top-2 left-3 text-destructive">{{ error }}</p>
      </div>
      <aside class="flex flex-col gap-2 p-3 border-l border-border bg-card">
        <h3 class="text-2xs uppercase tracking-wider text-muted-foreground">Power spectrum</h3>
        <PixelCanvas v-if="spec" :pixels="spec" class="w-full aspect-square bg-black" />
        <h3 class="text-2xs uppercase tracking-wider text-muted-foreground">Radial average</h3>
        <svg viewBox="0 0 100 40" class="w-full h-16 overflow-visible" preserveAspectRatio="none">
          <polyline :points="curve" fill="none" class="stroke-primary" stroke-width="1.5" vector-effect="non-scaling-stroke" />
        </svg>
        <p class="text-2xs text-muted-foreground">A dark centre and a flat ring mean no low-frequency clumps: the eye reads it as even grain.</p>
      </aside>
    </div>
    <p v-if="!data" class="grid place-content-center justify-items-center gap-2 text-sm text-muted-foreground">
      <span :class="bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-dots-nine'" class="size-8 opacity-60" />
      {{ bake === 'running' ? 'Ranking voids and clusters…' : 'No input needed: bake a tile.' }}
      <span class="text-2xs">Void-and-cluster, with the spectrum to prove it.</span>
    </p>
  </main>
</template>
