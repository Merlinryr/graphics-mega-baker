<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import PixelCanvas from '../../../../src/components/molecules/PixelCanvas.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import type { Pixels } from '../../../../src/utils/pixels'
import { edits, loadScene, radiance, type RcOpts } from './bake'
import { type Level, tonemap } from './rc'

const { input, options, report, live, canBake, bake } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const tool = ref<'light' | 'wall' | 'erase'>('light')
const view = ref<'light' | 'scene'>('light')
const color = ref('#ffc890')
const radius = ref(6)
const exposure = ref(1)
const scene = shallowRef<Pixels>()
const lit = shallowRef<{ rgb: Float32Array, levels: Level[], ms: number }>()
const error = ref('')

// no input yet: a light and a wall to paint on
function demo(): Pixels {
  const w = 256
  const data = new Uint8ClampedArray(w * w * 4)
  for (let i = 0; i < w * w; i++) {
    const x = i % w
    const y = (i / w) | 0
    if ((x - 64) ** 2 + (y - 128) ** 2 < 100) data.set([255, 200, 144, 255], i * 4)
    else if (x >= 140 && x < 148 && y >= 60 && y < 196) data.set([0, 0, 0, 255], i * 4)
  }
  return { data, width: w, height: w }
}
watch(input, async (i) => {
  try { scene.value = i ? edits.get(i) ?? await loadScene(i, options.value.max_size as number) : demo() }
  catch (e) { error.value = String(e) }
}, { immediate: true })

// coalesces edits: one GPU run in flight, the latest scene and options always get lit
let want = 0
let job: Promise<void> | undefined
function relight() {
  want++
  job ??= (async () => {
    for (let done = 0; done < want;) {
      const v = want
      lit.value = await radiance(scene.value!, options.value as unknown as RcOpts)
      error.value = ''
      done = v
    }
  })().catch((e) => { error.value = String(e) }).finally(() => { job = undefined })
}
watch([scene, options], () => scene.value && relight(), { deep: true })

const shown = computed(() => {
  const s = scene.value
  const l = lit.value
  return s && (view.value === 'light' && l?.rgb.length === s.width * s.height * 4 ? tonemap(s.width, s.height, l.rgb, exposure.value) : s)
})

function paint(e: PointerEvent) {
  const p = scene.value
  if (!e.buttons || !p) return
  const el = e.currentTarget as HTMLElement
  const k = Math.min(el.clientWidth / p.width, el.clientHeight / p.height) // object-contain fit
  const cx = (e.offsetX - el.clientWidth / 2) / k + p.width / 2
  const cy = (e.offsetY - el.clientHeight / 2) / k + p.height / 2
  const r = radius.value
  const rgba = tool.value === 'light' ? [...[1, 3, 5].map(i => Number.parseInt(color.value.slice(i, i + 2), 16)), 255] : tool.value === 'wall' ? [0, 0, 0, 255] : [0, 0, 0, 0]
  for (let y = Math.max(0, Math.ceil(cy - r)); y <= Math.min(p.height - 1, cy + r); y++) {
    for (let x = Math.max(0, Math.ceil(cx - r)); x <= Math.min(p.width - 1, cx + r); x++)
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) p.data.set(rgba, (y * p.width + x) * 4)
  }
  const next = { data: p.data, width: p.width, height: p.height } // a new object re-lights and redraws
  if (input.value) edits.set(input.value, next)
  scene.value = next
}
// shortcut: a stroke that ends while a bake runs is written by the next bake, not this one
const commit = () => { if (input.value && live.value && canBake.value) void bake() }
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-sun-horizon size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Radiance cascades</span>
      <Segmented v-model="tool" class="ml-auto" label="Brush" :options="[{ value: 'light', label: 'light' }, { value: 'wall', label: 'wall' }, { value: 'erase', label: 'erase' }]" />
      <input v-if="tool === 'light'" v-model="color" type="color" aria-label="Light colour" class="size-6 p-0 rounded-sm border border-border bg-transparent">
      <label class="flex items-center gap-2 w-32 text-2xs">
        <span class="shrink-0 font-mono w-10">r {{ radius }}</span>
        <Slider v-model="radius" :min="1" :max="32" :step="1" aria-label="Brush radius" />
      </label>
      <label class="flex items-center gap-2 w-36 text-2xs">
        <span class="shrink-0 font-mono w-12">ev {{ Math.log2(exposure).toFixed(1) }}</span>
        <Slider :model-value="Math.log2(exposure)" :min="-6" :max="6" :step="0.1" aria-label="Exposure" @update:model-value="exposure = 2 ** $event" @dblclick="exposure = 1" />
      </label>
      <Segmented v-model="view" label="View" :options="[{ value: 'light', label: 'light' }, { value: 'scene', label: 'scene' }]" />
    </div>

    <div class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile v-if="scene" label="Size" :value="`${scene.width}×${scene.height}`" :hint="input ? 'painting edits the next bake' : 'demo scene: drop a PNG to bake files'" />
      <StatTile v-if="lit" label="Cascades" :value="lit.levels.length" :hint="`${lit.levels.at(-1)!.n} rays on top · reach ${Math.round(lit.levels.at(-1)!.b)} px`" />
      <StatTile v-if="lit" label="GPU" :value="`${lit.ms.toFixed(1)} ms`" hint="flood · cascades · gather, per edit" />
      <StatTile v-if="data" label="Brute force" :value="`${(data.reference_error * 100).toFixed(1)}%`" hint="mean error, last bake" :tone="data.reference_error < 0.1 ? 'good' : 'bad'" />
    </div>

    <div class="relative grid min-h-0 p-2">
      <PixelCanvas v-if="shown" :pixels="shown" class="size-full object-contain cursor-crosshair touch-none" @pointerdown="paint" @pointermove="paint" @pointerup="commit" />
      <span class="absolute bottom-2 right-2 font-mono text-2xs text-muted-foreground">paint lights and walls · opaque RGB emits, opaque black blocks, transparent is empty</span>
      <p v-if="error" class="absolute top-2 left-3 text-destructive">{{ error }}</p>
    </div>
  </main>
</template>
