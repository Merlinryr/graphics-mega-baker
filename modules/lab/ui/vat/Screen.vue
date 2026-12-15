<script setup lang="ts">
import { computed, ref } from 'vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { useVatView, type VatReport } from './useVatView'

const COUNT = 100
const { status: bake, report, run, outUrl } = useBaker()
const data = computed(() => report.value?.data as (VatReport & { vertices: number, bones: number, frames: number }) | undefined)
const canvas = ref<HTMLCanvasElement>()
const { status } = useVatView(canvas, data, f => `${outUrl(f)}?r=${run.value}`, COUNT)
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-film-strip size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Vertex animation</span>
    </div>

    <div v-if="data" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="Texture" :value="`${data.width}×${data.height}`" :hint="`${data.frames} frames × ${data.rows} row(s)`" />
      <StatTile label="Mode" :value="data.mode" :hint="data.mode === 'bone' ? `${data.bones} bones` : `${data.vertices.toLocaleString()} vertices`" />
      <StatTile label="Clips" :value="data.clips.length" :hint="data.clips.map(c => c.name).join(' · ')" />
      <StatTile label="Instances" :value="COUNT" hint="one draw call, clip = i mod clips" />
    </div>
    <div v-else />

    <div class="relative min-h-0">
      <canvas v-show="data?.clips.length" ref="canvas" class="absolute inset-0 size-full" />
      <p v-if="status === 'error'" class="absolute top-2 left-3 text-destructive">Preview failed; see the console.</p>
      <p v-if="!data?.clips.length" class="grid place-content-center justify-items-center gap-2 h-full text-sm text-muted-foreground">
        <span :class="bake === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-film-strip'" class="size-8 opacity-60" />
        {{ bake === 'running' ? 'Sampling frames…' : data ? 'No animation clips: only pivots were baked (uv2/uv3).' : 'Drop an animated .glb, then bake.' }}
        <span class="text-2xs">A crowd of instances, each playing a clip from the baked texture.</span>
      </p>
    </div>
  </main>
</template>
