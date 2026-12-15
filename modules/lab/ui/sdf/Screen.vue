<script setup lang="ts">
import { computed, ref } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { useGpuView } from '../../../../src/composables/useGpuView'

const FS = /* wgsl */`
@fragment fn fs(v: V) -> @location(0) vec4f {
  let uv = fit(v.pos.xy, u.a.y);
  let d = textureSampleLevel(t, s, uv, 0.0).r - 0.5 + u.a.z * 0.5; // > 0 inside; offset grows or shrinks the shape
  let aa = max(fwidth(d), 1e-4);
  if (!inside(uv)) { return vec4f(bg, 1.0); }
  let shape = smoothstep(-aa, aa, d);
  let edge = 1.0 - smoothstep(0.0, 1.5 * aa, abs(d));
  var c: vec3f;
  if (u.a.x < 0.5) { // field: inside warm, outside cool, isolines every 1/20
    let iso = 1.0 - smoothstep(0.0, 2.0 * aa * 20.0, abs(fract(d * 20.0) - 0.5) * 2.0 - 0.9);
    c = mix(vec3f(0.25, 0.4, 0.6), primary, step(0.0, d)) * (0.35 + 0.65 * abs(d) * 2.0) * (0.75 + 0.25 * iso);
    c = mix(c, vec3f(1.0), edge);
  } else if (u.a.x < 1.5) { // shape at the chosen offset
    c = vec3f(shape);
  } else { // glow and outline, the effects an SDF buys for free
    let glow = exp(min(d, 0.0) * 12.0) * (1.0 - shape);
    c = vec3f(0.08) * shape + primary * glow * 0.8 + vec3f(1.0) * edge;
  }
  return vec4f(c, 1.0);
}`

const { status: bake, report, run, outUrl } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const url = computed(() => data.value && `${outUrl(data.value.png)}?r=${run.value}`)
const mode = ref(0)
const zoom = ref(1)
const offset = ref(0)
const canvas = ref<HTMLCanvasElement>()
const { status, error } = useGpuView(canvas, FS, url, () => [mode.value, zoom.value, offset.value, 0])
const wheel = (e: WheelEvent) => { zoom.value = Math.min(32, Math.max(0.25, zoom.value * (e.deltaY < 0 ? 1.15 : 1 / 1.15))) }
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-circle-half-tilt size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Distance field</span>
      <template v-if="data">
        <label class="flex items-center gap-2 ml-auto w-48 text-2xs">
          <span class="shrink-0 font-mono w-16">offset {{ offset.toFixed(2) }}</span>
          <Slider v-model="offset" :min="-1" :max="1" :step="0.01" aria-label="Edge offset" @dblclick="offset = 0" />
        </label>
        <Segmented v-model="mode" label="View" :options="[{ value: 0, label: 'field' }, { value: 1, label: 'shape' }, { value: 2, label: 'glow' }]" />
      </template>
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="Size" :value="`${data.width}×${data.height}`" :hint="`spread ±${data.spread} px`" />
      <StatTile label="Passes" :value="data.passes" hint="seed · flood · JFA+1 · encode" />
      <StatTile label="GPU" :value="`${data.gpu_ms} ms`" hint="submit → done, all passes" />
      <StatTile label="JFA error" :value="`${data.jfa_max_error_px} px`" :hint="`mean ${data.jfa_mean_error_px} px vs brute force`" :tone="data.jfa_max_error_px < 1 ? 'good' : 'bad'" />
    </div>
    <div v-else />

    <div class="relative min-h-0" @wheel.prevent="wheel" @dblclick="zoom = 1">
      <canvas v-show="data" ref="canvas" class="absolute inset-0 size-full" />
      <span v-if="data" class="absolute bottom-2 right-2 font-mono text-2xs text-muted-foreground">{{ zoom.toFixed(2) }}× · wheel to zoom · double-click to fit</span>
      <p v-if="status === 'error'" class="absolute top-2 left-3 text-destructive">{{ error }}</p>
      <p v-if="!data" class="grid place-content-center justify-items-center gap-2 h-full text-sm text-muted-foreground">
        <span :class="bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-circle-half-tilt'" class="size-8 opacity-60" />
        {{ bake === 'running' ? 'Flooding…' : 'Drop a PNG with a shape, then bake.' }}
        <span class="text-2xs">GPU jump flooding, checked against brute force on every bake.</span>
      </p>
    </div>
  </main>
</template>
