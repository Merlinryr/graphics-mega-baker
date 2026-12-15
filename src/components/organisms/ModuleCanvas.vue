<script setup lang="ts">
import { convertFileSrc } from '@tauri-apps/api/core'
import { computed, ref, watch } from 'vue'
import { useBaker } from '../../composables/useBaker'
import { useLayout } from '../../composables/useLayout'
import { useSource } from '../../composables/useSource'
import { bytes } from '../../utils/format'
import { moduleIcon, moduleUi } from '../../utils/moduleUi'
import FilePreview from '../molecules/FilePreview.vue'

// The canvas shows data: the module's result view, or any input/output file full size; the strip below picks which.
const { id: moduleId, module, input, accepts, report, files, busy, progress, run, outUrl } = useBaker()
const { source } = useSource()
const { tray } = useLayout()
const screen = computed(() => moduleUi(moduleId, 'Screen'))

interface Item { key: string, path: string, url: string, bytes?: number }
const inputs = computed<Item[]>(() => !source.value
  ? []
  : source.value.dir
    ? source.value.files.map(f => ({ key: `in:${f.path}`, path: f.path, url: convertFileSrc(`${input.value}/${f.path}`), bytes: f.bytes }))
    : [{ key: 'in:', path: input.value, url: convertFileSrc(input.value), bytes: source.value.bytes }])
const outputs = computed<Item[]>(() => files.value.map(f => ({ key: `out:${f.path}`, path: f.path, url: outUrl(f.path), bytes: f.bytes })))

// one selection: 'result' or an item key; a new input shows the input, a new bake shows its result
const selected = ref('result')
watch(inputs, l => { selected.value = module.value?.editor ? 'result' : l[0]?.key ?? 'result' })
watch(report, (r) => { if (r) selected.value = 'result' })
const item = computed(() => [...inputs.value, ...outputs.value].find(i => i.key === selected.value))
const MAX = 60
</script>

<template>
  <main class="grid min-w-0 min-h-0" :class="tray ? 'grid-rows-[1fr_8.25rem]' : 'grid-rows-[1fr]'">
    <section class="grid min-h-0">
      <div v-if="item" class="grid grid-rows-[2rem_1fr] min-h-0">
        <header class="flex items-center gap-2 px-3 border-b border-border text-muted-foreground">
          <span class="px-1.5 rounded-sm border font-mono text-2xs uppercase" :class="item.key.startsWith('out:') ? 'border-primary text-primary' : 'border-border'">{{ item.key.startsWith('out:') ? 'output' : 'input' }}</span>
          <span class="font-mono text-foreground truncate select-text" :title="item.path">{{ item.path }}</span>
          <span class="ml-auto font-mono text-2xs">{{ bytes(item.bytes) }}</span>
        </header>
        <FilePreview :key="`${run}:${item.key}`" :url="item.url" :path="item.path" :bytes="item.bytes" fill />
      </div>
      <component :is="screen" v-else-if="screen" :key="moduleId" />
    </section>

    <nav v-if="tray" class="flex gap-4 px-3 py-2 border-t border-border bg-card overflow-x-auto" aria-label="Canvas content">
      <section v-if="screen" class="flex flex-col gap-1 shrink-0">
        <h3 class="text-2xs font-medium uppercase tracking-wider text-muted-foreground">Result</h3>
        <button class="tile grid place-items-center gap-1 aspect-square rounded-sm border bg-muted" :aria-pressed="!item" @click="selected = 'result'">
          <span :class="moduleIcon(moduleId)" class="size-6 text-primary" />
          <span class="font-mono text-2xs">{{ moduleId }}</span>
        </button>
      </section>
      <section v-if="accepts.length" class="flex flex-col gap-1 shrink-0">
        <h3 class="text-2xs font-medium uppercase tracking-wider text-muted-foreground">Input <span v-if="inputs.length > 1" class="normal-case tracking-normal">· {{ inputs.length }}</span></h3>
        <div v-if="inputs.length" class="flex gap-2">
          <button v-for="i in inputs.slice(0, MAX)" :key="i.key" class="tile" :aria-pressed="selected === i.key" @click="selected = i.key">
            <FilePreview :url="i.url" :path="i.path" :bytes="i.bytes" still />
          </button>
        </div>
        <p v-else class="tile grid place-items-center aspect-square text-center rounded-sm border border-dashed border-border text-2xs text-muted-foreground">Drop a file</p>
      </section>
      <span v-if="accepts.length" class="i-ph-arrow-right self-center size-4 shrink-0 text-muted-foreground" />
      <section class="flex flex-col gap-1 shrink-0">
        <h3 class="text-2xs font-medium uppercase tracking-wider text-muted-foreground">Output <span v-if="outputs.length" class="normal-case tracking-normal">· {{ outputs.length }}</span></h3>
        <div v-if="outputs.length" class="flex gap-2">
          <button v-for="o in outputs.slice(0, MAX)" :key="`${run}:${o.key}`" class="tile" :aria-pressed="selected === o.key" @click="selected = o.key">
            <FilePreview :url="o.url" :path="o.path" :bytes="o.bytes" still />
          </button>
        </div>
        <p v-else class="tile grid place-items-center aspect-square text-center rounded-sm border border-dashed border-border text-2xs text-muted-foreground">
          {{ busy ? `${Math.round(progress * 100)}%` : 'Bake' }}
        </p>
      </section>
    </nav>
  </main>
</template>