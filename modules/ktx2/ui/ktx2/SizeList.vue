<script setup lang="ts">
import { computed, ref } from 'vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import SizeBar from '../../../../src/components/molecules/SizeBar.vue'
import { bytes } from '../../../../src/utils/format'

interface Row { name: string, status: string, kind?: string, source_bytes?: number, bytes?: number, ratio?: number, error?: string, width?: number, height?: number }
const props = defineProps<{ rows: Row[] }>()

type Sort = 'saved' | 'size' | 'ratio' | 'name'
const sort = ref<Sort>('saved')
const filter = ref('all')
const statuses = computed(() => ['all', ...new Set(props.rows.map(r => r.status))].map(s => ({ value: s, label: s === 'all' ? `all ${props.rows.length}` : `${s} ${props.rows.filter(r => r.status === s).length}` })))
const scale = computed(() => Math.max(1, ...props.rows.flatMap(r => [r.source_bytes ?? 0, r.bytes ?? 0])))
const key: Record<Sort, (r: Row) => number | string> = {
  saved: r => -((r.source_bytes ?? 0) - (r.bytes ?? 0)),
  size: r => -(r.source_bytes ?? 0),
  ratio: r => -(r.ratio ?? 0),
  name: r => r.name,
}
const shown = computed(() => props.rows.filter(r => filter.value === 'all' || r.status === filter.value)
  .sort((a, b) => { const [x, y] = [key[sort.value](a), key[sort.value](b)]; return x < y ? -1 : x > y ? 1 : 0 }))
</script>

<template>
  <div class="flex flex-col min-h-0">
    <div class="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-border">
      <Segmented v-model="filter" label="Status" :options="statuses" />
      <span class="ml-auto text-2xs text-muted-foreground">sort</span>
      <Segmented v-model="sort" label="Sort" :options="[{ value: 'saved', label: 'saved' }, { value: 'size', label: 'size' }, { value: 'ratio', label: 'ratio' }, { value: 'name', label: 'name' }]" />
    </div>
    <ul class="flex-1 min-h-0 overflow-y-auto divide-y divide-border font-mono text-2xs">
      <li v-for="r in shown" :key="r.name" class="grid grid-cols-[minmax(0,1fr)_4.5rem_minmax(6rem,12rem)_8.5rem_3.5rem] items-center gap-3 px-3 py-1.5 hover:bg-muted">
        <span class="truncate" :title="r.name">{{ r.name }}</span>
        <span class="truncate" :class="{ 'text-destructive': r.status === 'failed', 'text-muted-foreground': r.status === 'skipped' }">{{ r.kind ?? r.status }}</span>
        <span v-if="r.error" class="col-span-3 truncate text-destructive" :title="r.error">{{ r.error }}</span>
        <template v-else>
          <SizeBar :before="r.source_bytes ?? 0" :after="r.bytes" :scale="scale" />
          <span class="text-right text-muted-foreground">{{ bytes(r.source_bytes) }} → <span class="text-foreground">{{ bytes(r.bytes) }}</span></span>
          <span class="text-right" :class="(r.ratio ?? 0) < 1 ? 'text-destructive' : 'text-primary'">{{ r.ratio }}×</span>
        </template>
      </li>
    </ul>
  </div>
</template>
