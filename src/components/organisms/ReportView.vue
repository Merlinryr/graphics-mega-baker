<script setup lang="ts">
import { type Component, computed, defineAsyncComponent } from 'vue'

const props = defineProps<{ moduleId: string, report: Record<string, any> }>()

// A module's frontend folder is found by convention, so the Rust registry stays the only list.
const views = import.meta.glob<Component>('../../../modules/*/ui/Report.vue', { import: 'default' })
const view = computed(() => {
  const load = views[`../../../modules/${props.moduleId}/ui/Report.vue`]
  return load && defineAsyncComponent(load)
})
</script>

<template>
  <component :is="view" v-if="view" :report="report" />
  <pre v-else class="text-xs font-mono text-muted-foreground whitespace-pre-wrap break-all">{{ JSON.stringify(report, null, 2) }}</pre>
</template>
