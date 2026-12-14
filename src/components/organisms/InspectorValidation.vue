<script setup lang="ts">
import type { Report } from '../../composables/useModel'
import { computed } from 'vue'
import { useModel } from '../../composables/useModel'

const { report } = useModel()
const groups = computed(() => [
  { title: 'Errors', icon: 'i-ph-x-circle-fill text-destructive', list: report.value!.errors as Report[] },
  { title: 'Warnings', icon: 'i-ph-warning-fill text-primary', list: report.value!.warnings as Report[] },
].filter(g => g.list.length))
</script>

<template>
  <div class="flex flex-col gap-3 p-3">
    <p v-if="!groups.length" class="flex items-center gap-1.5 text-muted-foreground">
      <span class="i-ph-check-circle-fill size-4 text-primary" /> No issues found
    </p>
    <section v-for="g in groups" :key="g.title" class="flex flex-col gap-1">
      <h3 class="text-2xs font-medium uppercase tracking-wider text-muted-foreground">{{ g.title }} <span class="font-mono">{{ g.list.length }}</span></h3>
      <ul class="flex flex-col">
        <li v-for="(e, i) in g.list" :key="i" class="flex gap-2 py-1 border-b border-border break-words">
          <span :class="g.icon" class="size-3.5 mt-0.5" />
          <span class="min-w-0 flex flex-col">
            <span>{{ e.message }}</span>
            <span class="font-mono text-2xs text-muted-foreground break-all">{{ e.path || '/' }}</span>
          </span>
        </li>
      </ul>
    </section>
  </div>
</template>
