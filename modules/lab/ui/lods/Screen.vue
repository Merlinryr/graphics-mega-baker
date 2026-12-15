<script setup lang="ts">
import { computed, ref } from 'vue'
import ModelPreview from '../../../../src/components/molecules/ModelPreview.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import StatTile from '../../../../src/components/molecules/StatTile.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import type { Level } from './chain'

const { report, outUrl, run } = useBaker()
const levels = computed(() => (report.value?.data.levels ?? []) as (Level & { file: string })[])
const pick = ref(0)
const level = computed(() => levels.value[Math.min(pick.value, levels.value.length - 1)])
</script>

<template>
  <main v-if="level" class="grid grid-rows-[2rem_auto_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-stack size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">LODs</span>
      <Segmented v-model="pick" label="Level" :options="levels.map(l => ({ value: l.level, label: `lod${l.level}` }))" class="ml-auto" />
    </div>
    <div class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 p-2 border-b border-border">
      <StatTile label="Triangles" :value="level.triangles.toLocaleString()" :hint="`target ${level.target.toLocaleString()}`" :tone="level.hit ? 'good' : 'bad'" />
      <StatTile label="Error" :value="level.error.toPrecision(3)" hint="max deviation, mesh units" />
      <StatTile label="Switch distance" :value="level.distance.toPrecision(3)" hint="mesh units, 1080p · 60° fov" />
      <StatTile label="Screen coverage" :value="level.coverage.toPrecision(3)" hint="bounding sphere ÷ screen height" />
    </div>
    <ModelPreview :key="`${run}:${level.file}`" :url="outUrl(level.file)" />
  </main>
  <p v-else class="grid place-items-center text-sm text-muted-foreground">Drop a .glb and bake: each LOD shows here with its triangle count and switch distance.</p>
</template>
