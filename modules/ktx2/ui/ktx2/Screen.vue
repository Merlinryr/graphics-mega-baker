<script setup lang="ts">
import { computed } from 'vue'
import RateCurve from '../../../../src/components/molecules/RateCurve.vue'
import ImageCompare from '../../../../src/components/molecules/ImageCompare.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { bytes } from '../../../../src/utils/format'
import SizeList from './SizeList.vue'
import { useKtx2View } from './useKtx2View'

const { input, report, status } = useBaker()
const { data, file, view, chan, level, zoom, frame, score, output, levelOptions, hasSource } = useKtx2View()
const name = computed(() => input.value.split(/[\\/]/).pop())
const isImage = computed(() => data.value?.mode === 'single' || data.value?.mode === 'decode')
const rows = computed(() => data.value?.mode === 'batch'
  ? data.value.results.map((r: any) => ({ ...r, name: r.path }))
  : data.value?.mode === 'gltf' ? data.value.images.map((r: any) => ({ ...r, name: r.name || `image ${r.image}`, status: 'converted' })) : [])
const curve = computed(() => (data.value?.curve as any[] | undefined)?.map(p => ({ ...p, label: `λ ${p.lambda}` })))
const psnr = computed(() => !score.value ? '–' : score.value.psnr === Infinity ? 'lossless' : `${score.value.psnr.toFixed(1)} dB`)
const tiles = computed(() => {
  const d = data.value
  if (!d || d.mode === 'decode') return []
  return [
    { label: 'Source', value: bytes(d.source_bytes) },
    { label: d.mode === 'single' ? 'KTX2' : 'Output', value: bytes(d.bytes) },
    { label: 'Ratio', value: `${d.ratio}×`, tone: d.ratio >= 1 ? 'good' : 'bad', hint: d.ratio < 1 ? 'output is larger' : undefined },
    ...d.mode === 'single'
      ? [{ label: 'PSNR', value: psnr.value, hint: 'source vs. output, this mip' }, { label: 'Texture', value: `${d.width}×${d.height}`, hint: `${d.levels} mips · ${d.kind} · ${report.value?.options.codec}` }]
      : d.mode === 'batch'
        ? [{ label: 'Files', value: `${d.converted} / ${d.files}`, hint: `${d.skipped} skipped · ${d.failed} failed`, tone: d.failed ? 'bad' : undefined }]
        : [{ label: 'Textures', value: d.images.length, hint: d.file }],
  ] as { label: string, value: string, hint?: string, tone?: 'good' | 'bad' }[]
})
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-2 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-file-zip size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">KTX2</span>
      <span v-if="name" class="ml-2 font-mono text-foreground truncate" :title="input">{{ name }}</span>
      <div v-if="isImage" class="ml-auto flex items-center gap-2">
        <Segmented v-if="data?.mode === 'single'" v-model="view" label="View" :options="[{ value: 'split', label: 'split' }, { value: 'flip', label: 'flip', title: 'Alternates source and KTX2' }, { value: 'source', label: 'src' }, { value: 'output', label: 'ktx2' }, { value: 'diff', label: 'diff', title: 'Error ×8' }]" />
        <Segmented v-model="chan" label="Channel" :options="['rgb', 'r', 'g', 'b', 'a'].map(c => ({ value: c as any, label: c }))" />
        <Segmented v-if="levelOptions.length > 1" v-model="level" label="Mip level" :options="levelOptions" />
        <Segmented v-model="zoom" label="Zoom" :options="[{ value: 0, label: 'fit' }, { value: 1, label: '1×' }, { value: 4, label: '4×' }]" />
      </div>
    </div>

    <div v-if="tiles.length" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile v-for="t in tiles" :key="t.label" v-bind="t" />
    </div>
    <div v-else />

    <div v-if="isImage && frame" class="grid min-h-0" :class="curve && 'grid-cols-[1fr_16rem]'">
      <ImageCompare :under="frame.under" :over="frame.over" :zoom="zoom" />
      <aside v-if="curve" class="flex flex-col gap-2 p-3 border-l border-border bg-card overflow-auto">
        <h3 class="text-2xs uppercase tracking-wider text-muted-foreground">UASTC RDO</h3>
        <RateCurve v-model="file" :points="[...curve, { file: data!.file, label: `output λ ${report?.options.rdo ?? 0}`, bytes: data!.bytes, psnr: data!.psnr }]" />
      </aside>
    </div>
    <SizeList v-else-if="rows.length" :rows="rows" />
    <p v-else class="flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
      <span :class="status === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-file-zip'" class="size-8 opacity-60" />
      <template v-if="status === 'running'">Encoding…</template>
      <template v-else-if="isImage">Decoding preview{{ output ? '' : '…' }}</template>
      <template v-else>
        Drop an image, a folder or a glTF, then bake.
        <span class="text-2xs">{{ hasSource ? 'You will compare source and KTX2 side by side, per mip and channel.' : 'Folders and glTFs list every texture with its size before and after.' }}</span>
      </template>
    </p>
  </main>
</template>
