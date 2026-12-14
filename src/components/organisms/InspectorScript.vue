<script setup lang="ts">
import { useModel } from '../../composables/useModel'
import { useScript } from '../../composables/useScript'
import { Button } from '../atoms/button'

const { edited, reset } = useModel()
const { code, status, log, run, exportGlb } = useScript()
</script>

<template>
  <div class="flex flex-col h-full">
    <div class="flex items-center gap-1 h-9 px-2 border-b border-border shrink-0">
      <Button size="xs" :disabled="status === 'running'" @click="run">
        <span :class="status === 'running' ? 'i-ph-circle-notch animate-spin' : 'i-ph-play-fill'" class="size-3.5" /> Run
      </Button>
      <Button size="xs" variant="outline" :disabled="!edited || status === 'running'" @click="reset">
        <span class="i-ph-arrow-counter-clockwise size-3.5" /> Reset
      </Button>
      <Button size="xs" variant="outline" class="ml-auto" :disabled="!edited || status === 'running'" @click="exportGlb">
        <span class="i-ph-export size-3.5" /> Export .glb
      </Button>
    </div>
    <textarea
      v-model="code"
      spellcheck="false"
      aria-label="glTF-Transform script"
      class="flex-1 min-h-40 p-2 bg-background font-mono text-2xs leading-relaxed resize-none outline-none select-text"
      @keydown.ctrl.enter.prevent="run"
    />
    <ul class="h-32 shrink-0 overflow-y-auto p-2 border-t border-border font-mono text-2xs select-text">
      <li v-if="!log.length" class="text-muted-foreground">Ctrl+Enter to run</li>
      <li v-for="(l, i) in log" :key="i" class="break-words" :class="{ info: 'text-muted-foreground', warn: 'text-primary', error: 'text-destructive' }[l.level]">{{ l.text }}</li>
    </ul>
  </div>
</template>
