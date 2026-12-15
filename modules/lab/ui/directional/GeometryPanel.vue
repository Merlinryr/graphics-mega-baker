<script setup lang="ts">
import { computed } from 'vue'
import PanelSection from '../../../../src/components/molecules/PanelSection.vue'
import { bytes } from '../../../../src/utils/format'
import type { Stats } from './useDirectionalSource'

const props = defineProps<{ stats?: Stats, failed?: string }>()
const n = (v: number) => v.toLocaleString()
const rows = computed(() => {
  const s = props.stats
  if (!s) return []
  return [
    ['Vertices', n(s.vertices)],
    ['Triangles', n(s.triangles)],
    ['Bounds', s.bounds.map(v => v.toPrecision(4)).join(' × ')],
    ['Radius', s.radius.toPrecision(4)],
    ['Normals', s.normals === 'missing' ? 'generated' : s.normals],
    ['UVs', s.uvs === 'missing' ? 'missing' : `${s.uvs} · ${s.uv_channel}`],
    ['Tangents', s.tangents],
    ['Boundary edges', n(s.boundary_edges)],
    ['Working memory', bytes(s.memory)],
  ] as [string, string][]
})
</script>

<template>
  <PanelSection icon="i-ph-cube" title="Geometry">
    <p v-if="failed" class="text-2xs text-destructive">{{ failed }}</p>
    <p v-else-if="!stats" class="text-2xs text-muted-foreground">No mesh yet.</p>
    <dl v-else class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-2xs">
      <template v-for="[k, v] in rows" :key="k">
        <dt class="text-muted-foreground">{{ k }}</dt>
        <dd class="text-right truncate" :title="v">{{ v }}</dd>
      </template>
    </dl>
    <p v-if="stats?.opposing_faces" class="px-2 py-1 border-l-2 border-primary text-2xs text-muted-foreground">
      {{ n(stats.opposing_faces) }} faces oppose their vertex normals: flipped winding or normals, which shade inside-out.
    </p>
    <p v-if="stats?.uvs === 'missing'" class="text-2xs text-muted-foreground">No UVs: only the per-vertex output can bake this mesh.</p>
  </PanelSection>
</template>
