<script setup lang="ts">
import { convertFileSrc } from '@tauri-apps/api/core'
import { computed, ref, shallowRef, watch } from 'vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import PixelCanvas from '../../../../src/components/molecules/PixelCanvas.vue'
import ExampleToggle from '../../../../src/components/molecules/ExampleToggle.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { decodePixels, type Pixels, urlPixels } from '../../../../src/utils/pixels'
import { demo, fromPixels, type Gauss, gaussianize, repeatTile, tile } from './stochastic'

const SIZE = 512
const { status: bake, report, run, outUrl, input, example } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const repeat = ref(4)
const source = shallowRef<{ src: Pixels, g: Gauss, baked: boolean }>()
const png = async (f: string) => decodePixels(new Uint8Array(await (await fetch(`${outUrl(f)}?r=${run.value}`)).arrayBuffer()), 'image/png')

// the baked T and LUT when there are some, else the input or the demo exemplar Gaussianised here with the same code
watch([data, input, example], async ([d, path, ex]) => {
  if (!d && !path && !ex) return void (source.value = undefined)
  const src = path ? await urlPixels(convertFileSrc(path)) : demo()
  const g = d ? fromPixels(await png(d.t), await png(d.lut), d as Pick<Gauss, 'basis' | 'min' | 'extent'>) : gaussianize(src, 256, true)
  source.value = { src, g, baked: !!d }
}, { immediate: true })
const views = computed(() => source.value && { naive: repeatTile(source.value.src, SIZE, SIZE, repeat.value), stochastic: tile(source.value.g, SIZE, SIZE, repeat.value) })
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-shuffle size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Stochastic tiling</span>
      <span class="text-2xs">{{ source?.baked ? `bake #${run}` : bake === 'running' ? 'baking…' : input ? 'input, not baked yet' : example ? 'example: demo exemplar' : '' }}</span>
      <ExampleToggle v-if="!data && !input" />
      <label class="flex items-center gap-2 ml-auto w-44 text-2xs">
        <span class="shrink-0 w-14 font-mono">{{ repeat }}×{{ repeat }}</span>
        <Slider v-model="repeat" :min="1" :max="12" :step="1" aria-label="Repeats" />
      </label>
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="Exemplar" :value="`${data.width}×${data.height}`" :hint="data.decorrelate ? 'PCA colour space' : 'RGB'" />
      <StatTile label="LUT" :value="data.lut_width" hint="inverse histogram entries" />
      <StatTile label="Histogram KS" :value="data.histogram_ks" hint="stochastic vs input, worst channel" :tone="data.histogram_ks < 0.05 ? 'good' : 'bad'" />
    </div>
    <div v-else />

    <div v-if="views" class="grid grid-cols-2 gap-2 p-2 min-h-0">
      <figure v-for="(p, k) in views" :key="k" class="relative min-h-0 grid">
        <PixelCanvas :pixels="p" class="size-full object-contain min-h-0" />
        <figcaption class="absolute top-1 left-2 text-2xs uppercase tracking-wider text-muted-foreground">{{ k === 'naive' ? 'tiled' : 'histogram-preserving blend' }}</figcaption>
      </figure>
    </div>
    <div v-else class="grid place-items-center">
      <button class="px-3 py-1.5 rounded-md border border-border bg-muted text-xs" @click="example = true">Show example</button>
    </div>
  </main>
</template>
