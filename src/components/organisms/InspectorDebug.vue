<script setup lang="ts">
import { useBaker } from '../../composables/useBaker'
import { useSource } from '../../composables/useSource'
import DataTable from '../molecules/DataTable.vue'
import StatTile from '../molecules/StatTile.vue'

const { status, progress, run, ms, log, files, options, report, input, out, clearLog } = useBaker()
const { source } = useSource()
const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour12: false })
const json = (v: unknown) => JSON.stringify(v, (k, x) => k === 'files' ? `[${(x as unknown[]).length} files]` : x, 2)
</script>

<template>
  <div class="flex flex-col gap-3 p-3 select-text">
    <div class="grid grid-cols-3 gap-2">
      <StatTile label="Status" :value="status" :hint="status === 'running' ? `${Math.round(progress * 100)}%` : undefined" :tone="status === 'error' ? 'bad' : status === 'done' ? 'good' : undefined" />
      <StatTile label="Run" :value="run ? `#${run}` : '–'" />
      <StatTile label="Time" :value="ms ? `${ms} ms` : '–'" />
    </div>

    <section class="flex flex-col gap-1">
      <h3 class="flex items-center text-2xs font-medium uppercase tracking-wider text-muted-foreground">
        Log
        <button class="ml-auto normal-case tracking-normal hover:text-foreground" @click="clearLog">clear</button>
      </h3>
      <ol class="max-h-64 overflow-y-auto rounded-sm border border-border bg-background p-2 font-mono text-2xs leading-relaxed">
        <li v-for="(l, i) in log" :key="i" class="flex gap-2 break-all" :class="{ info: '', warn: 'text-primary', error: 'text-destructive' }[l.level]">
          <span class="shrink-0 text-muted-foreground">{{ time(l.t) }}</span>{{ l.text }}
        </li>
        <li v-if="!log.length" class="text-muted-foreground">No bakes yet.</li>
      </ol>
    </section>

    <details open>
      <summary class="cursor-pointer text-2xs font-medium uppercase tracking-wider text-muted-foreground">Output files · {{ files.length }}</summary>
      <DataTable class="mt-1" :rows="files.map(f => ({ name: f.path, bytes: f.bytes }))" :cols="{ Size: 'bytes' }" />
    </details>
    <details>
      <summary class="cursor-pointer text-2xs font-medium uppercase tracking-wider text-muted-foreground">Input · {{ source?.dir ? `${source.files.length} files` : 'file' }}</summary>
      <p class="mt-1 font-mono text-2xs break-all">{{ input || '–' }}</p>
      <DataTable v-if="source?.dir" class="mt-1" :rows="source.files.map(f => ({ name: f.path, bytes: f.bytes }))" :cols="{ Size: 'bytes' }" />
    </details>
    <details>
      <summary class="cursor-pointer text-2xs font-medium uppercase tracking-wider text-muted-foreground">Options</summary>
      <pre class="mt-1 font-mono text-2xs whitespace-pre-wrap break-all">{{ json(options) }}</pre>
    </details>
    <details>
      <summary class="cursor-pointer text-2xs font-medium uppercase tracking-wider text-muted-foreground">Raw report</summary>
      <pre class="mt-1 font-mono text-2xs whitespace-pre-wrap break-all">{{ report ? json(report) : '–' }}</pre>
      <p class="mt-1 font-mono text-2xs text-muted-foreground break-all">{{ out }}</p>
    </details>
  </div>
</template>
