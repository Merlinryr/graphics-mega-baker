<script setup lang="ts">
import { computed, ref } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { useMsdfText } from './useMsdfText'

const { status: bake, report, run, outUrl } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const jsonUrl = computed(() => data.value && `${outUrl(data.value.json)}?r=${run.value}`)
const pngUrl = computed(() => data.value && `${outUrl(data.value.png)}?r=${run.value}`)
const view = ref<'text' | 'atlas'>('text')
const text = ref('The quick brown fox\njumps over the lazy dog.\n0123456789 !?&@#%')
const size = ref(48)
const canvas = ref<HTMLCanvasElement>()
const { status, error, font } = useMsdfText(canvas, jsonUrl, pngUrl, text, size)
const scale = computed(() => font.value ? size.value / font.value.atlas.size : 1)
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-2 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-text-aa size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">MSDF glyphs</span>
      <Segmented v-if="data" v-model="view" class="ml-auto" label="View" :options="[{ value: 'text', label: 'text' }, { value: 'atlas', label: 'atlas' }]" />
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="Glyphs" :value="data.glyphs" :hint="data.missing ? `missing: ${data.missing}` : undefined" :tone="data.missing ? 'bad' : undefined" />
      <StatTile label="Atlas" :value="`${data.width}×${data.height}`" :hint="font?.atlas.type" />
      <StatTile label="Kerning" :value="data.kerning_pairs" hint="pairs" />
      <StatTile label="Scale" :value="`${scale.toFixed(1)}×`" hint="screen px / atlas px" :tone="scale >= 4 ? 'good' : undefined" />
    </div>
    <div v-else />

    <div v-show="data && view === 'text'" class="grid grid-rows-[auto_1fr] min-h-0">
      <div class="flex items-center gap-3 px-3 py-2 border-b border-border">
        <textarea v-model="text" rows="2" class="flex-1 min-w-0 px-2 py-1 rounded-sm border border-border bg-transparent font-mono text-xs resize-y outline-none focus-visible:ring-1 focus-visible:ring-ring" aria-label="Preview text" />
        <label class="flex items-center gap-2 w-56 text-2xs text-muted-foreground">
          <span class="shrink-0 font-mono w-12">{{ size }}px</span>
          <Slider v-model="size" :min="8" :max="512" aria-label="Font size" />
        </label>
      </div>
      <div class="min-h-0 overflow-auto bg-black">
        <canvas ref="canvas" class="block" />
        <p v-if="status === 'error'" class="p-3 text-xs text-destructive">{{ error }}</p>
      </div>
    </div>

    <div v-if="data && view === 'atlas'" class="min-h-0 grid place-items-center p-4 bg-checker overflow-auto">
      <img :src="pngUrl" alt="Baked atlas" class="max-w-full max-h-full [image-rendering:pixelated]">
    </div>

    <p v-if="!data" class="flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
      <span :class="bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-text-aa'" class="size-8 opacity-60" />
      <template v-if="bake === 'running'">Baking glyphs…</template>
      <template v-else>
        Drop a TTF or OTF, then bake.
        <span class="text-2xs">The preview renders your text from the atlas with WebGPU.</span>
      </template>
    </p>
  </main>
</template>
