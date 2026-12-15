<script setup lang="ts">
import { computed, ref } from 'vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { useGpuView } from '../../../../src/composables/useGpuView'

// a = (channel: 0 rgb, 1 r, 2 g, 3 b, zoom, -, -)
const FS = /* wgsl */`
@fragment fn fs(v: V) -> @location(0) vec4f {
  let uv = fit(v.pos.xy, u.a.y);
  let c = textureLoad(t, vec2i(clamp(uv, vec2f(0.0), vec2f(0.9999)) * u.tex), 0).rgb;
  if (!inside(uv)) { return vec4f(bg, 1.0); }
  if (u.a.x < 0.5) { return vec4f(c, 1.0); }
  return vec4f(vec3f(c[u32(u.a.x) - 1u]), 1.0);
}`

const { status: bake, report, run, outUrl } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const url = computed(() => data.value && `${outUrl(data.value.png)}?r=${run.value}`)
const channel = ref(0)
const canvas = ref<HTMLCanvasElement>()
const { status, error } = useGpuView(canvas, FS, url, () => [channel.value, 1, 0, 0])
const line = (f: (e: number) => number) => (data.value?.eavg as number[] ?? []).map((e, i, a) => `${(i / (a.length - 1)) * 100},${40 - f(e) * 40}`).join(' ')
const lost = computed(() => data.value ? Math.round((1 - data.value.eavg.at(-1)) * 100) : 0)
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-sun-horizon size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">BRDF lookup</span>
      <Segmented v-if="data" v-model="channel" class="ml-auto" label="Channel" :options="[{ value: 0, label: 'rgb' }, { value: 1, label: 'scale' }, { value: 2, label: 'bias' }, { value: 3, label: 'sheen' }]" />
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="LUT" :value="`${data.size}²`" :hint="`${data.samples} samples / texel`" />
      <StatTile label="GPU" :value="`${data.gpu_ms} ms`" hint="submit → done" />
      <StatTile label="Lost at rough 1" :value="`${lost}%`" hint="single-scatter energy loss" :tone="lost > 20 ? 'bad' : undefined" />
    </div>
    <div v-else />

    <div v-show="data" class="grid grid-cols-[1fr_16rem] min-h-0">
      <div class="relative min-h-0">
        <canvas ref="canvas" class="absolute inset-0 size-full" />
        <span class="absolute bottom-2 left-3 font-mono text-2xs text-muted-foreground">x NdotV 0 → 1 · y roughness 0 → 1</span>
        <p v-if="status === 'error'" class="absolute top-2 left-3 text-destructive">{{ error }}</p>
      </div>
      <aside class="flex flex-col gap-2 p-3 border-l border-border bg-card">
        <h3 class="text-2xs uppercase tracking-wider text-muted-foreground">White furnace</h3>
        <svg viewBox="0 0 100 40" class="w-full h-24 overflow-visible" preserveAspectRatio="none">
          <polyline :points="line(e => e)" fill="none" class="stroke-foreground" stroke-width="1.5" vector-effect="non-scaling-stroke" />
          <polyline :points="line(e => 1 - e)" fill="none" class="stroke-primary" stroke-width="1.5" vector-effect="non-scaling-stroke" />
        </svg>
        <p class="flex gap-3 font-mono text-2xs"><span>— E<sub>avg</sub></span><span class="text-primary">— lost</span><span class="ml-auto text-muted-foreground">roughness →</span></p>
        <p class="text-2xs text-muted-foreground">
          A white sphere in a white room should vanish. The orange curve is the light single-scatter GGX loses; add <code class="font-mono text-foreground">1 + F0 · (1/E − 1)</code> to win it back (Fdez-Agüera).
        </p>
      </aside>
    </div>
    <p v-if="!data" class="grid place-content-center justify-items-center gap-2 text-sm text-muted-foreground">
      <span :class="bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-sun-horizon'" class="size-8 opacity-60" />
      {{ bake === 'running' ? 'Integrating…' : 'No input needed: bake the LUT.' }}
      <span class="text-2xs">Split-sum GGX and Charlie sheen in one texture, plus exact floats.</span>
    </p>
  </main>
</template>
