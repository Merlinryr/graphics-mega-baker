<script setup lang="ts">
import { computed, ref } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { useGpuView } from '../../../../src/composables/useGpuView'

// a = (mode, zoom, depth, tilt x)  b = (tilt y, light angle, max steps, relaxed)
const FS = /* wgsl */`
fn hc(uv: vec2f) -> vec2f { let c = textureSampleLevel(t, s, uv, 0.0); return vec2f(c.r, c.g * c.g); }
fn heat(x: f32) -> vec3f {
  let k = clamp(x, 0.0, 1.0);
  return mix(mix(vec3f(0.02, 0.03, 0.08), vec3f(0.2, 0.35, 0.8), smoothstep(0.0, 0.33, k)),
             mix(primary, vec3f(1.0), smoothstep(0.66, 1.0, k)), smoothstep(0.33, 0.66, k));
}
@fragment fn fs(v: V) -> @location(0) vec4f {
  var uv = fit(v.pos.xy, u.a.y);
  let maxSteps = u.b.z;
  if (u.a.x > 2.5) { return vec4f(vec3f(sqrt(hc(uv).y)), 1.0); }
  let dir = normalize(vec3f(u.a.w, u.b.x, -1.0));
  let ray = dir.xy / -dir.z * u.a.z; // uv per unit of height descended
  let rl = length(ray);
  var z = 1.0;
  var n = 0.0;
  if (u.a.x > 1.5) { // linear march, the baseline cone stepping replaces
    let dz = 1.0 / maxSteps;
    loop { if (n >= maxSteps || z <= hc(uv).x) { break; } z -= dz; uv += ray * dz; n += 1.0; }
    return vec4f(heat(n / maxSteps), 1.0);
  }
  var last = vec3f(uv, z);
  loop {
    let c = hc(uv);
    let gap = z - c.x;
    if (n >= maxSteps || gap < 0.002) { break; }
    let dz = c.y * gap / (rl + c.y) + 0.0005; // largest step that stays inside the texel's empty cone
    last = vec3f(uv, z);
    z -= dz;
    uv += ray * dz;
    n += 1.0;
  }
  if (u.b.w > 0.5) { // a relaxed cone lets the last step land inside the surface once: bisect back to the hit
    var b = vec3f(uv, z);
    for (var i = 0; i < 6; i++) { let m = (last + b) * 0.5; if (m.z > hc(m.xy).x) { last = m; } else { b = m; } }
    uv = b.xy;
    z = b.z;
    n += 6.0;
  }
  if (u.a.x > 0.5) { return vec4f(heat(n / maxSteps), 1.0); }
  let e = 1.0 / u.tex;
  let nrm = normalize(vec3f(hc(uv - vec2f(e.x, 0.0)).x - hc(uv + vec2f(e.x, 0.0)).x, hc(uv - vec2f(0.0, e.y)).x - hc(uv + vec2f(0.0, e.y)).x, 2.0 * e.x / u.a.z));
  let l = normalize(vec3f(cos(u.b.y), sin(u.b.y), 0.8));
  // soft shadow: march toward the light, the closest grazing ratio dims the hit
  var sh = 1.0;
  var p = vec3f(uv, z + 0.01);
  let ld = vec3f(l.xy / l.z * u.a.z, 1.0) / 24.0;
  for (var i = 0; i < 24; i++) { p += ld; sh = min(sh, clamp((p.z - hc(p.xy).x) * 12.0 / f32(i + 1) * 24.0, 0.0, 1.0)); }
  let albedo = mix(vec3f(0.35, 0.3, 0.27), vec3f(0.9, 0.82, 0.7), z);
  return vec4f(albedo * (0.18 + 0.82 * max(dot(nrm, l), 0.0) * sh), 1.0);
}`

const { status: bake, report, run, outUrl } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const url = computed(() => data.value && `${outUrl(data.value.png)}?r=${run.value}`)
const mode = ref(0)
const zoom = ref(1)
const depth = ref(0.08)
const tilt = ref([0.35, 0.25])
const light = ref(0.8)
const steps = ref(48)
const canvas = ref<HTMLCanvasElement>()
const { status, error } = useGpuView(canvas, FS, url, () => [mode.value, zoom.value, depth.value, tilt.value[0], tilt.value[1], light.value, steps.value, data.value?.relaxed ? 1 : 0])

function drag(e: PointerEvent) {
  if (!e.buttons) return
  const k = e.shiftKey ? 'light' : 'tilt'
  if (k === 'light') light.value += e.movementX * 0.01
  else tilt.value = [Math.max(-2, Math.min(2, tilt.value[0] + e.movementX * 0.005)), Math.max(-2, Math.min(2, tilt.value[1] + e.movementY * 0.005))]
}
const wheel = (e: WheelEvent) => { zoom.value = Math.min(16, Math.max(0.25, zoom.value * (e.deltaY < 0 ? 1.15 : 1 / 1.15))) }
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-mountains size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Cone step relief</span>
      <template v-if="data">
        <label class="flex items-center gap-2 ml-auto w-40 text-2xs">
          <span class="shrink-0 font-mono w-16">depth {{ depth.toFixed(2) }}</span>
          <Slider v-model="depth" :min="0.01" :max="0.3" :step="0.01" aria-label="Relief depth" />
        </label>
        <label class="flex items-center gap-2 w-36 text-2xs">
          <span class="shrink-0 font-mono w-14">{{ steps }} steps</span>
          <Slider v-model="steps" :min="4" :max="128" :step="1" aria-label="Max steps" />
        </label>
        <Segmented v-model="mode" label="View" :options="[{ value: 0, label: 'lit' }, { value: 1, label: 'cone steps', title: 'Steps per pixel with cone stepping' }, { value: 2, label: 'linear steps', title: 'Steps per pixel with a plain linear march, for comparison' }, { value: 3, label: 'cones' }]" />
      </template>
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="Size" :value="`${data.size}²`" :hint="data.layout" />
      <StatTile label="GPU" :value="`${data.gpu_ms} ms`" :hint="`${data.slices} slices, UI kept responsive`" />
      <StatTile label="Mean cone" :value="data.mean_cone" hint="wider cones, fewer steps" :tone="data.mean_cone > 0.2 ? 'good' : undefined" />
    </div>
    <div v-else />

    <div class="relative min-h-0 cursor-grab active:cursor-grabbing" @pointermove="drag" @wheel.prevent="wheel" @dblclick="zoom = 1">
      <canvas v-show="data" ref="canvas" class="absolute inset-0 size-full touch-none" />
      <span v-if="data" class="absolute bottom-2 right-2 font-mono text-2xs text-muted-foreground">
        drag to tilt · shift+drag moves the light · wheel zooms
        <template v-if="mode === 1 || mode === 2"> · black 0 → white {{ steps }} steps</template>
      </span>
      <p v-if="status === 'error'" class="absolute top-2 left-3 text-destructive">{{ error }}</p>
      <p v-if="!data" class="grid place-content-center justify-items-center gap-2 h-full text-sm text-muted-foreground">
        <span :class="bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-mountains'" class="size-8 opacity-60" />
        {{ bake === 'running' ? 'Measuring cones…' : 'Drop a height map, then bake.' }}
        <span class="text-2xs">Relief in a few texture reads per pixel instead of dozens. Compare the step heatmaps.</span>
      </p>
    </div>
  </main>
</template>
