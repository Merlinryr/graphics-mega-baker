<script setup lang="ts">
import { computed } from 'vue'
import PixelCanvas from '../../../../src/components/molecules/PixelCanvas.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import { bytes } from '../../../../src/utils/format'
import { useAtlasView } from './useAtlasView'

const { status } = useBaker()
const { data, page, level, hover, overlay, entries, pageEntries, layers, pixels, fill, levelOptions } = useAtlasView()
const pg = computed(() => data.value?.pages?.[page.value])
const pct = (v: number) => `${Math.round(v * 100)}%`
const tiles = computed(() => {
  const d = data.value
  type Tile = { label: string, value: string | number, hint?: string, tone?: 'good' | 'bad' }
  if (!d) return [] as Tile[]
  if (d.mode === 'gltf') {
    return [
      { label: 'Materials', value: `${d.materials_before} → ${d.materials_after}`, tone: d.materials_after < d.materials_before ? 'good' : undefined, hint: 'used by primitives' },
      { label: 'Atlases', value: d.atlases.length },
      { label: 'Skipped', value: d.skipped.length, tone: d.skipped.length ? 'bad' : undefined },
      { label: 'GLB', value: bytes(d.bytes), hint: `from ${bytes(d.source_bytes)}` },
    ] as Tile[]
  }
  const total = d.pages.reduce((s: number, p: any) => s + p.bytes, 0)
  return [
    { label: 'Images', value: entries.value.length },
    { label: d.layout === 'array' ? 'Layers' : 'Pages', value: d.layout === 'array' ? d.pages[0].layers : d.pages.length, hint: `${pg.value?.width}×${pg.value?.height}` },
    ...d.layout === 'pages' ? [{ label: 'Fill', value: pct(fill(page.value)), hint: 'image area / page area', tone: fill(page.value) < 0.5 ? 'bad' : 'good' }] : [],
    { label: 'KTX2', value: bytes(total), hint: `${pg.value?.levels} mips · ${data.value?.kind}` },
  ] as Tile[]
})
</script>

<template>
  <main class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-2 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-squares-four size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Atlas</span>
      <div v-if="data?.pages" class="ml-auto flex items-center gap-2">
        <Segmented v-if="data.layout === 'pages' && data.pages.length > 1" v-model="page" label="Page" :options="data.pages.map((p: any, i: number) => ({ value: i, label: `p${i}`, title: `fill ${pct(fill(i))}` }))" />
        <Segmented v-if="levelOptions.length > 1" v-model="level" label="Mip level" :options="levelOptions" />
        <Segmented v-if="data.layout === 'pages'" v-model="overlay" label="Overlay" :options="[{ value: 'rects', label: 'rects' }, { value: 'off', label: 'off' }]" />
      </div>
    </div>

    <div v-if="tiles.length" class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile v-for="t in tiles" :key="t.label" v-bind="t" />
    </div>
    <div v-else />

    <!-- packed pages: the page with every image's rect; hover one for its pixels and UVs -->
    <div v-if="data?.layout === 'pages' && pixels && pg" class="relative min-h-0 grid place-items-center p-4 bg-checker overflow-hidden">
      <div class="relative max-w-full max-h-full" :style="{ aspectRatio: `${pg.width} / ${pg.height}`, height: '100%' }">
        <PixelCanvas :pixels="pixels" class="absolute inset-0 size-full" />
        <svg v-if="overlay === 'rects'" class="absolute inset-0 size-full" :viewBox="`0 0 ${pg.width} ${pg.height}`" @pointerleave="hover = undefined">
          <rect
            v-for="e in pageEntries"
            :key="e.name"
            :x="e.x" :y="e.y" :width="e.w" :height="e.h"
            class="stroke-primary [vector-effect:non-scaling-stroke]"
            :class="hover === e ? 'fill-primary/30' : 'fill-transparent hover:fill-primary/15'"
            @pointerenter="hover = e"
          />
        </svg>
      </div>
      <dl v-if="hover" class="absolute left-3 bottom-3 grid grid-cols-[auto_1fr] gap-x-3 px-3 py-2 rounded-md border border-border bg-card/95 font-mono text-2xs">
        <dt class="text-muted-foreground">name</dt><dd>{{ hover.name }}</dd>
        <dt class="text-muted-foreground">px</dt><dd>{{ hover.x }}, {{ hover.y }} · {{ hover.w }}×{{ hover.h }}</dd>
        <dt class="text-muted-foreground">uv</dt><dd>{{ hover.uv.map(v => v.toFixed(4)).join(', ') }}</dd>
      </dl>
    </div>

    <!-- array texture: one card per layer -->
    <div v-else-if="data?.layout === 'array' && pixels" class="min-h-0 overflow-y-auto grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] content-start gap-2 p-3">
      <figure v-for="(e, i) in entries" :key="e.name" class="flex flex-col gap-1">
        <div class="aspect-square grid place-items-center rounded-sm border border-border bg-checker overflow-hidden">
          <PixelCanvas v-if="layers[i]" :pixels="layers[i]" class="max-w-full max-h-full" />
        </div>
        <figcaption class="font-mono text-2xs truncate" :title="e.name">{{ i }} · {{ e.name }}</figcaption>
      </figure>
    </div>

    <!-- glTF: which materials merged, and why the others did not -->
    <div v-else-if="data?.mode === 'gltf'" class="min-h-0 overflow-y-auto flex flex-col gap-4 p-3 text-xs">
      <section v-for="a in data.atlases" :key="a.material" class="flex flex-col gap-1">
        <h3 class="font-medium">atlas_{{ a.material }} <span class="font-mono text-2xs text-muted-foreground">{{ a.width }}×{{ a.height }} · {{ a.slots.join(', ') }}</span></h3>
        <p class="flex flex-wrap gap-1">
          <span v-for="m in a.merged" :key="m" class="px-1.5 rounded-sm border border-border font-mono text-2xs">{{ m || 'unnamed' }}</span>
        </p>
      </section>
      <section v-if="data.skipped.length" class="flex flex-col gap-1">
        <h3 class="font-medium text-muted-foreground">Not atlased</h3>
        <p v-for="(s, i) in data.skipped" :key="i" class="font-mono text-2xs"><span class="text-foreground">{{ s.name || s.materials?.join(', ') || `material ${s.material}` }}</span> — <span class="text-muted-foreground">{{ s.reason }}</span></p>
      </section>
    </div>

    <p v-else class="flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
      <span :class="status === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-squares-four'" class="size-8 opacity-60" />
      <template v-if="status === 'running'">Packing…</template>
      <template v-else-if="data">Decoding pages…</template>
      <template v-else>
        Drop a folder of images or a glTF, then bake.
        <span class="text-2xs">Pages show every packed rect; hover one for its pixel rect and UVs.</span>
      </template>
    </p>
  </main>
</template>
