<script setup lang="ts">
import type { Report } from '../../composables/useModel'
import { computed } from 'vue'
import { useModel } from '../../composables/useModel'
import { bytes } from '../../utils/format'
import DataTable from '../molecules/DataTable.vue'
import InspectorCompress from './InspectorCompress.vue'

const { report } = useModel()
const d = computed(() => report.value!)
const n = (x?: number | null) => x?.toLocaleString() ?? '–'

const summary = computed(() => {
  const s = d.value.summary
  return [
    ['File', bytes(s.file_bytes)],
    ['Triangles', n(s.triangles)],
    ['Vertices', `${n(s.vertices)} (${n(s.upload_vertices)} up)`],
    ['Draw calls', n(s.draw_calls)],
    ['Meshes', `${n(s.meshes)} · ${n(s.primitives)} prims`],
    ['Materials', n(s.materials)],
    ['Textures', `${n(s.images)} · ${bytes(s.texture_bytes)}`],
    ['Texture GPU', bytes(s.texture_gpu_bytes)],
    ['Nodes', `${n(s.nodes)} · ${n(s.scenes)} scenes`],
    ['Animations', n(s.animations)],
    ['Skins', n(s.skins)],
    ['Cameras', n(s.cameras)],
  ]
})

const ext = computed(() => (d.value.extensions.used as string[]).map(e => ({ e, required: (d.value.extensions.required as string[]).includes(e) })))

const tables = computed(() => ([
  ['Scenes', d.value.scenes, { Verts: 'vertices', Tris: 'triangles', Draws: 'draw_calls' }],
  ['Meshes', d.value.meshes, { Prims: 'primitives', Verts: 'vertices', Tris: 'triangles', Size: 'bytes', Uses: 'instances' }],
  ['Materials', d.value.materials, { 'Alpha': 'alpha_mode', '2-sided': 'double_sided', 'Tex': 'textures', 'Uses': 'instances' }],
  ['Animations', d.value.animations, { Chan: 'channels', Keys: 'keyframes', Sec: 'duration', Size: 'bytes' }],
  ['Skins', d.value.skins, { Joints: 'joints' }],
  ['Nodes', d.value.nodes, { Mesh: 'mesh', Children: 'children' }],
] as [string, Report[], Record<string, string>][]).filter(([, rows]) => rows.length))
</script>

<template>
  <div class="flex flex-col gap-3 p-3">
    <p class="font-mono text-2xs text-muted-foreground">
      glTF {{ d.asset.version ?? '?' }}<template v-if="d.asset.generator"> · {{ d.asset.generator }}</template>
    </p>

    <InspectorCompress />

    <dl class="grid grid-cols-2 gap-px rounded-md overflow-hidden border border-border bg-border">
      <div v-for="[k, v] in summary" :key="k" class="flex flex-col gap-0.5 min-w-0 px-2 py-1.5 bg-background">
        <dt class="text-2xs uppercase tracking-wider text-muted-foreground">{{ k }}</dt>
        <dd class="font-mono truncate" :title="v">{{ v }}</dd>
      </div>
    </dl>
    <p class="text-2xs text-muted-foreground">{{ d.summary.texture_gpu_note }}</p>

    <div v-if="ext.length" class="flex flex-wrap gap-1">
      <span v-for="x in ext" :key="x.e" class="px-1.5 py-0.5 rounded-sm border font-mono text-2xs" :class="x.required ? 'border-primary text-primary' : 'border-border text-muted-foreground'" :title="x.required ? 'required' : 'used'">{{ x.e }}</span>
    </div>

    <details v-for="[title, rows, cols] in tables" :key="title" class="group" open>
      <summary class="flex items-center gap-1 cursor-pointer list-none text-2xs font-medium uppercase tracking-wider text-muted-foreground hover:text-foreground">
        <span class="i-ph-caret-right size-3 group-open:rotate-90 transition-transform" />
        {{ title }} <span class="font-mono">{{ rows.length }}</span>
      </summary>
      <DataTable class="mt-1" :rows="rows" :cols="cols" />
    </details>
  </div>
</template>
