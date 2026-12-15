<script setup lang="ts">
import { computed, ref } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { useGpuView } from '../../../../src/composables/useGpuView'

// a = (view, slice z, channel, coverage)  b = (volume side, atlas columns, yaw, pitch)  c = (density)
// The atlas is the 3D texture: bilinear inside a slice, lerp across slices (a half-texel clamp at the slice edges).
const FS = /* wgsl */`
fn slice(xy: vec2f, z: i32) -> vec4f {
  let n = u.b.x;
  let cols = i32(u.b.y);
  let zz = (z % i32(n) + i32(n)) % i32(n);
  let cell = vec2f(f32(zz % cols), f32(zz / cols)) * n;
  return textureSampleLevel(t, s, (cell + clamp(fract(xy) * n, vec2f(0.5), vec2f(n - 0.5))) / u.tex, 0.0);
}
fn vol(q: vec3f) -> vec4f {
  let z = q.z * u.b.x - 0.5;
  let z0 = floor(z);
  return mix(slice(q.xy, i32(z0)), slice(q.xy, i32(z0) + 1), z - z0);
}
fn remap(x: f32, a: f32, b: f32, c: f32, d: f32) -> f32 { return c + (x - a) / (b - a) * (d - c); }
// Schneider's density: Perlin-Worley eroded by the Worley fBm, a height gradient, then coverage. Box: |x|, |z| < 1, 0 < y < 0.5.
fn density(w: vec3f) -> f32 {
  if (any(abs(w.xz) > vec2f(1.0))) { return 0.0; }
  let h = w.y * 2.0;
  let n = vol(vec3f(w.x, w.z, w.y) * 0.5 + 0.5);
  let shape = remap(n.r, n.g * 0.625 + n.b * 0.25 + n.a * 0.125 - 1.0, 1.0, 0.0, 1.0);
  let grad = smoothstep(0.0, 0.2, h) * (1.0 - smoothstep(0.5, 1.0, h));
  return saturate(remap(shape * grad, 1.0 - u.a.w, 1.0, 0.0, 1.0)) * u.a.w;
}
fn hg(c: f32, g: f32) -> f32 { return (1.0 - g * g) / (12.566371 * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
@fragment fn fs(v: V) -> @location(0) vec4f {
  if (u.a.x < 0.5) { // 2×2 tiles of one slice: seams would show at the cross
    let p = (v.pos.xy - u.res * 0.5) / (min(u.res.x, u.res.y) * 0.5) + 1.0;
    if (any(p < vec2f(0.0)) || any(p > vec2f(2.0))) { return vec4f(bg, 1.0); }
    let c = vol(vec3f(p, u.a.y));
    if (u.a.z < 0.5) { return vec4f(c.rgb, 1.0); }
    return vec4f(vec3f(c[u32(u.a.z) - 1u]), 1.0);
  }
  let uv = (v.pos.xy - 0.5 * u.res) / u.res.y * vec2f(1.0, -1.0);
  let at = vec3f(0.0, 0.2, 0.0);
  let ro = at + 3.2 * vec3f(cos(u.b.w) * sin(u.b.z), sin(u.b.w), cos(u.b.w) * cos(u.b.z));
  let fw = normalize(at - ro);
  let rt = normalize(cross(fw, vec3f(0.0, 1.0, 0.0)));
  let rd = normalize(fw * 1.6 + rt * uv.x + cross(rt, fw) * uv.y);
  let sky = mix(vec3f(0.62, 0.7, 0.82), vec3f(0.22, 0.38, 0.64), saturate(rd.y * 1.5 + 0.3));
  let t0 = (vec3f(-1.0, 0.0, -1.0) - ro) / rd;
  let t1 = (vec3f(1.0, 0.5, 1.0) - ro) / rd;
  let lo = min(t0, t1);
  let hi = max(t0, t1);
  let tn = max(max(max(lo.x, lo.y), lo.z), 0.0);
  let tf = min(min(hi.x, hi.y), hi.z);
  if (tf <= tn) { return vec4f(sky, 1.0); }
  let sun = normalize(vec3f(0.6, 0.7, 0.3));
  let phase = mix(hg(dot(rd, sun), 0.6), hg(dot(rd, sun), -0.3), 0.3);
  let dt = (tf - tn) / 64.0;
  let jitter = fract(52.9829189 * fract(dot(v.pos.xy, vec2f(0.06711056, 0.00583715)))); // interleaved gradient noise
  var tr = 1.0;
  var col = vec3f(0.0);
  for (var i = 0; i < 64; i++) {
    let p = ro + rd * (tn + (f32(i) + jitter) * dt);
    let d = density(p) * u.c.x;
    if (d < 0.001) { continue; }
    var od = 0.0;
    for (var j = 1; j <= 6; j++) { od += density(p + sun * f32(j) * 0.05) * u.c.x * 0.05; }
    let a = 1.0 - exp(-d * dt);
    col += tr * a * (vec3f(1.0, 0.96, 0.88) * exp(-od) * (phase * 8.0 + 0.4) + vec3f(0.3, 0.38, 0.5) * 0.5);
    tr *= 1.0 - a;
    if (tr < 0.01) { break; }
  }
  return vec4f(sky * tr + col, 1.0);
}`

const { status: bake, report, run, outUrl } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const view = ref(1)
const volume = ref<'shape' | 'detail'>('shape')
const vol = computed(() => data.value?.[view.value ? 'shape' : volume.value] as { png: string, size: number, cols: number } | undefined)
const url = computed(() => vol.value && `${outUrl(vol.value.png)}?r=${run.value}`)
const [z, channel, coverage, density, yaw, pitch] = [ref(0.5), ref(0), ref(0.55), ref(24), ref(0.7), ref(0.35)]
const canvas = ref<HTMLCanvasElement>()
const { status, error } = useGpuView(canvas, FS, url, () => [view.value, z.value, channel.value, coverage.value, vol.value?.size ?? 1, vol.value?.cols ?? 1, yaw.value, pitch.value, density.value])
function orbit(e: PointerEvent) {
  if (!view.value || !(e.buttons & 1)) return
  yaw.value -= e.movementX * 0.01
  pitch.value = Math.min(1.4, Math.max(-0.2, pitch.value + e.movementY * 0.01))
}
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-cloud size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Cloud noise</span>
      <template v-if="data">
        <label class="flex items-center gap-2 ml-auto w-40 text-2xs">
          <span class="shrink-0 w-16">{{ view ? `cover ${Math.round(coverage * 100)}%` : `z ${Math.round(z * vol!.size)}` }}</span>
          <Slider v-if="view" v-model="coverage" :min="0" :max="1" :step="0.01" aria-label="Coverage" />
          <Slider v-else v-model="z" :min="0" :max="1" :step="0.001" aria-label="Slice" />
        </label>
        <template v-if="!view">
          <Segmented v-model="volume" label="Volume" :options="[{ value: 'shape', label: 'shape' }, { value: 'detail', label: 'detail' }]" />
          <Segmented v-model="channel" label="Channel" :options="[{ value: 0, label: 'rgb' }, { value: 1, label: 'r' }, { value: 2, label: 'g' }, { value: 3, label: 'b' }, { value: 4, label: 'a' }]" />
        </template>
        <Segmented v-model="view" label="View" :options="[{ value: 0, label: 'slices' }, { value: 1, label: 'cloud' }]" />
      </template>
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile v-for="k in ['shape', 'detail']" :key="k" :label="k" :value="`${data[k].size}³`" :hint="`${data[k].cols}×${data[k].rows} atlas · ${data[k].gpu_ms} ms GPU`" />
      <StatTile label="Seam" :value="Math.max(data.shape.seam_ratio, data.detail.seam_ratio)" hint="wrap step ÷ inner step, worst axis" :tone="Math.max(data.shape.seam_ratio, data.detail.seam_ratio) < 1.5 ? 'good' : 'bad'" />
    </div>
    <div v-else />

    <div class="relative min-h-0" :class="view ? 'cursor-grab active:cursor-grabbing touch-none' : ''" @pointermove="orbit">
      <canvas v-show="data" ref="canvas" class="absolute inset-0 size-full" />
      <span v-if="data && view" class="absolute bottom-2 left-3 font-mono text-2xs text-muted-foreground">drag to orbit · shape volume only, no detail erosion</span>
      <p v-if="status === 'error'" class="absolute top-2 left-3 text-destructive">{{ error }}</p>
      <p v-if="!data" class="grid place-content-center justify-items-center gap-2 h-full text-sm text-muted-foreground">
        <span :class="bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-cloud'" class="size-8 opacity-60" />
        {{ bake === 'running' ? 'Scattering Worley points…' : 'No input needed: bake the volumes (Live bakes on open).' }}
        <span class="text-2xs">Horizon Zero Dawn's Perlin-Worley shape and Worley detail, tileable in 3D.</span>
      </p>
    </div>
  </main>
</template>
