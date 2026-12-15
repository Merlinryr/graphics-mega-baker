<script setup lang="ts">
import type { Pixels } from '../../../../src/utils/pixels'
import { useIntervalFn } from '@vueuse/core'
import { computed, ref, shallowRef, watch } from 'vue'
import ImageCompare from '../../../../src/components/molecules/ImageCompare.vue'
import RateCurve from '../../../../src/components/molecules/RateCurve.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { diff, urlPixels } from '../../../../src/utils/pixels'

const { status: bake, report, run, outUrl } = useBaker()
const data = computed(() => report.value?.data as Record<string, any> | undefined)
const view = ref<'split' | 'flip' | 'heat'>('split')
const zoom = ref(0)
const file = ref<string>()
const ref_ = shallowRef<Pixels>()
const shown = shallowRef<Pixels>()
const flipped = ref(false)
const flip = useIntervalFn(() => flipped.value = !flipped.value, 500, { immediate: false })
watch(view, v => v === 'flip' ? flip.resume() : flip.pause())

const load = (f: string) => urlPixels(`${outUrl(f)}?r=${run.value}`)
watch(data, async (d) => {
  file.value = d?.pick
  ref_.value = d && await load(d.reference)
}, { immediate: true })
// data too: a re-bake keeps the pick's name but not its pixels
watch([data, file], async ([, f]) => shown.value = f ? await load(f) : undefined, { immediate: true })

const codec = computed(() => data.value?.codecs.find((c: any) => c.file === file.value))
const heat = computed(() => ref_.value && shown.value && diff(ref_.value, shown.value).image)
const frame = computed(() => {
  const [a, b] = [ref_.value, shown.value]
  if (!a || !b) return undefined
  if (view.value === 'heat') return { under: heat.value! }
  if (view.value === 'flip') return { under: flipped.value ? b : a }
  return { under: a, over: b }
})
const pick = computed(() => data.value?.codecs.find((c: any) => c.file === data.value!.pick))
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-2 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-flask size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Texture compression lab</span>
      <div v-if="data" class="ml-auto flex items-center gap-2">
        <span v-if="view === 'flip'" class="font-mono text-2xs w-16">{{ flipped ? codec?.label : 'reference' }}</span>
        <Segmented v-model="view" label="View" :options="[{ value: 'split', label: 'split' }, { value: 'flip', label: 'flip', title: 'Alternates reference and codec' }, { value: 'heat', label: 'error', title: 'Per-texel error ×8' }]" />
        <Segmented v-model="zoom" label="Zoom" :options="[{ value: 0, label: 'fit' }, { value: 1, label: '1×' }, { value: 4, label: '4×' }]" />
      </div>
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="Pick" :value="pick?.label" :hint="`smallest at ≥ ${data.min_psnr} dB`" />
      <StatTile label="Shown" :value="codec ? `${codec.bpp} bpp` : '–'" :hint="codec && (codec.psnr === null ? 'lossless' : `${codec.psnr} dB PSNR`)" />
      <StatTile label="Texture" :value="`${data.width}×${data.height}`" :hint="`${data.codecs.length} codecs`" />
      <StatTile label="GPU vs CPU" :value="data.gpu_cpu_max ? `±${data.gpu_cpu_max}` : 'exact'" hint="neural WGSL decode vs reference" />
    </div>
    <div v-else />

    <div v-if="data && frame" class="grid grid-cols-[1fr_18rem] min-h-0">
      <ImageCompare :under="frame.under" :over="frame.over" :zoom="zoom" />
      <aside class="flex flex-col gap-2 p-3 border-l border-border bg-card overflow-auto">
        <h3 class="text-2xs uppercase tracking-wider text-muted-foreground">Size vs. quality</h3>
        <RateCurve v-model="file" :points="data.codecs" :pick="data.pick" />
      </aside>
    </div>
    <p v-else class="grid place-content-center justify-items-center gap-2 text-sm text-muted-foreground">
      <span :class="bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-flask'" class="size-8 opacity-60" />
      {{ bake === 'running' ? 'Training the neural codec…' : 'Drop a texture, then bake.' }}
      <span class="text-2xs">List KTX2 files in “compare” (a ktx2 RDO sweep) to put block and RDO beside neural.</span>
    </p>
  </main>
</template>
