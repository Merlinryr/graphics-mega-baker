<script setup lang="ts">
defineProps<{ report: { outputs: string[], data: { input_bytes: number, input_fnv1a: string, output_bytes: number } } }>()
</script>

<template>
  <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
    <dt class="text-muted-foreground">Input</dt>
    <dd class="font-mono">{{ report.data.input_bytes }} B · {{ report.data.input_fnv1a }}</dd>
    <dt class="text-muted-foreground">Wrote</dt>
    <dd class="font-mono">{{ report.outputs.join(', ') }} ({{ report.data.output_bytes }} B)</dd>
  </dl>
</template>
