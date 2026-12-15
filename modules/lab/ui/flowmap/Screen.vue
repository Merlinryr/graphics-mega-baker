<script setup lang="ts">
import { useRafFn } from '@vueuse/core'
import { computed, ref } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { useGpuView } from '../../../../src/composables/useGpuView'

// a = (view, speed, strength, time). Two-phase flow map (Vlachos, "Water Flow in Portal 2", 2010) on a 2×2 tiling.
const FS = /* wgsl */`
fn pattern(q: vec2f) -> vec3f {
  let g = q * 8.0;
  let chk = fract(dot(floor(g), vec2f(0.5))) * 2.0;
  let e = abs(fract(g) - 0.5);
  let tint = 0.5 + 0.5 * cos(6.2831853 * (q.x + vec3f(0.0, 0.33, 0.67)));
  return mix(tint * (0.55 + 0.45 * chk), vec3f(1.0), smoothstep(0.44, 0.5, max(e.x, e.y)) * 0.6);
}
@fragment fn fs(v: V) -> @location(0) vec4f {
  let p = (v.pos.xy - u.res * 0.5) / (min(u.res.x, u.res.y) * 0.5) + 1.0;
  if (any(p < vec2f(0.0)) || any(p > vec2f(2.0))) { return vec4f(bg, 1.0); }
  let m = textureSampleLevel(t, s, p, 0.0);
  if (u.a.x > 0.5) { return vec4f(m.rg, 0.0, 1.0); }
  let f = m.rg * 2.0 - 1.0;
  let ph = fract(u.a.w * u.a.y);
  // two layers half a cycle apart; each fades out at its own reset
  let c0 = pattern(p - f * ph * u.a.z);
  let c1 = pattern(p - f * fract(ph + 0.5) * u.a.z + 0.5);
  return vec4f(mix(c1, c0, 1.0 - abs(1.0 - 2.0 * ph)), 1.0);
}`

const { status: bake, report, run, outUrl } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const url = computed(() => data.value && `${outUrl(data.value.png)}?r=${run.value}`)
const view = ref(0)
const strength = ref(0.08)
const time = ref(0)
useRafFn(({ delta }) => { if (view.value === 0) time.value += delta / 1000 })
const canvas = ref<HTMLCanvasElement>()
const { status, error } = useGpuView(canvas, FS, url, () => [view.value, 0.5, strength.value, time.value])
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-wind size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Curl-noise flow map</span>
      <template v-if="data">
        <label v-if="view === 0" class="flex items-center gap-2 ml-auto w-44 text-2xs">
          <span class="shrink-0">strength</span>
          <Slider v-model="strength" :min="0" :max="0.3" :step="0.005" aria-label="Flow strength" />
        </label>
        <Segmented v-model="view" :class="view !== 0 && 'ml-auto'" label="View" :options="[{ value: 0, label: 'advected' }, { value: 1, label: 'flow map' }]" />
      </template>
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="Tile" :value="`${data.size}²`" :hint="`${data.cells} cells · ${data.octaves} octaves`" />
      <StatTile label="Divergence" :value="`${(data.divergence_8bit * 100).toFixed(2)}%`" hint="of mean speed, after 8-bit (0 in float)" />
      <StatTile label="Seam" :value="data.seam_ratio" hint="wrap step ÷ inner step, 1 = seamless" :tone="data.seam_ratio < 1.5 ? 'good' : 'bad'" />
    </div>
    <div v-else />

    <div class="relative min-h-0">
      <canvas v-show="data" ref="canvas" class="absolute inset-0 size-full" />
      <p v-if="status === 'error'" class="absolute top-2 left-3 text-destructive">{{ error }}</p>
      <p v-if="!data" class="grid place-content-center justify-items-center gap-2 h-full text-sm text-muted-foreground">
        <span :class="bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-wind'" class="size-8 opacity-60" />
        {{ bake === 'running' ? 'Taking the curl…' : 'No input needed: bake a flow map (Live bakes on open).' }}
        <span class="text-2xs">Divergence-free swirls from a tileable noise potential, shown advecting a test pattern.</span>
      </p>
    </div>
  </main>
</template>
