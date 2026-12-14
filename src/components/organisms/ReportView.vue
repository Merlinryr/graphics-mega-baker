<script setup lang="ts">
import { computed } from 'vue'
import { moduleUi } from '../../utils/moduleUi'

const props = defineProps<{ moduleId: string, report: Record<string, any> }>()
const view = computed(() => moduleUi(props.moduleId, 'Report'))
</script>

<template>
  <component :is="view" v-if="view" :report="report" />
  <pre v-else class="text-xs font-mono text-muted-foreground whitespace-pre-wrap break-all">{{ JSON.stringify(report, null, 2) }}</pre>
</template>
