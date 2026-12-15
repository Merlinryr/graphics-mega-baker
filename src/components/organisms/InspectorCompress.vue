<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useModel } from '../../composables/useModel'
import { useScript } from '../../composables/useScript'
import { type Codec, CODECS } from '../../utils/compress'
import { bytes } from '../../utils/format'
import { defaults } from '../../utils/schema'
import { Button } from '../atoms/button'
import SchemaForm from '../molecules/SchemaForm.vue'
import Segmented from '../molecules/Segmented.vue'

const model = useModel()
const { status, log, compress, exportGlb } = useScript()
const codec = ref<Codec>('meshopt')
const options = ref(defaults(CODECS.meshopt))
watch(codec, c => options.value = defaults(CODECS[c]))
const busy = computed(() => status.value === 'running')
const size = computed(() => {
  const a = model.original.value!.length, b = model.bytes.value!.length
  return `${bytes(a)} → ${bytes(b)} (${b <= a ? '−' : '+'}${Math.abs(Math.round((1 - b / a) * 100))}%)`
})
</script>

<template>
  <details class="group flex flex-col gap-2 rounded-md border border-border p-2">
    <summary class="flex items-center gap-1 cursor-pointer list-none text-2xs font-medium uppercase tracking-wider text-muted-foreground hover:text-foreground">
      <span class="i-ph-caret-right size-3 group-open:rotate-90 transition-transform" />
      Compress
      <span v-if="model.edited.value" class="ml-auto font-mono normal-case tracking-normal text-foreground">{{ size }}</span>
    </summary>
    <div class="flex flex-col gap-2 mt-2">
      <Segmented v-model="codec" label="Codec" :options="[{ value: 'meshopt', label: 'Meshopt' }, { value: 'draco', label: 'Draco' }]" />
      <SchemaForm v-model="options" :schema="CODECS[codec]" :disabled="busy" />
      <div class="flex items-center gap-1">
        <Button size="xs" :disabled="busy" @click="compress(codec, options)">
          <span :class="busy ? 'i-ph-circle-notch animate-spin' : 'i-ph-arrows-in'" class="size-3.5" /> Preview
        </Button>
        <Button size="xs" variant="outline" class="ml-auto" :disabled="!model.edited.value || busy" title="Back to the original" aria-label="Reset" @click="model.reset">
          <span class="i-ph-arrow-counter-clockwise size-3.5" />
        </Button>
        <Button size="xs" variant="outline" :disabled="!model.edited.value || busy" @click="exportGlb">
          <span class="i-ph-export size-3.5" /> Export .glb
        </Button>
      </div>
      <p v-if="status === 'error'" class="text-2xs text-destructive break-words">{{ log.at(-1)?.text }}</p>
    </div>
  </details>
</template>
