<script setup lang="ts">
import { bytes } from '../../utils/format'

type Row = Record<string, any>
defineProps<{ rows: Row[], cols: Record<string, string> }>()

const MAX_ROWS = 500
const name = (r: Row, i: number) => r.name || r.uri || `#${i}`
function cell(r: Row, key: string) {
  const v = r[key]
  if (key === 'bytes') return bytes(v)
  if (typeof v === 'number') return key === 'duration' ? v.toFixed(2) : v.toLocaleString()
  return String(v ?? '–')
}
</script>

<template>
  <table class="w-full font-mono text-2xs">
    <thead class="text-muted-foreground">
      <tr class="border-b border-border">
        <th class="py-1 text-left font-normal">Name</th>
        <th v-for="(_, h) in cols" :key="h" class="py-1 pl-2 text-right font-normal">{{ h }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(r, i) in rows.slice(0, MAX_ROWS)" :key="i" class="hover:bg-muted">
        <td class="max-w-40 truncate py-0.5" :title="name(r, i)">{{ name(r, i) }}</td>
        <td v-for="(key, h) in cols" :key="h" class="py-0.5 pl-2 text-right">{{ cell(r, key) }}</td>
      </tr>
    </tbody>
  </table>
  <p v-if="rows.length > MAX_ROWS" class="mt-1 text-muted-foreground">{{ rows.length - MAX_ROWS }} more in the JSON report</p>
</template>
