<script setup lang="ts">
import { bytes } from '../../../../src/utils/format'

defineProps<{ report: { options: Record<string, any>, data: Record<string, any> } }>()
</script>

<template>
  <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
    <dt class="text-muted-foreground">Mode</dt>
    <dd class="font-mono">{{ report.data.mode }} · {{ report.options.codec }} q{{ report.options.quality }}</dd>
    <template v-if="report.data.file">
      <dt class="text-muted-foreground">Wrote</dt>
      <dd class="font-mono truncate">{{ report.data.file }}</dd>
    </template>
    <template v-if="report.data.source_bytes != null">
      <dt class="text-muted-foreground">Bytes</dt>
      <dd class="font-mono">{{ bytes(report.data.source_bytes) }} → {{ bytes(report.data.bytes) }} ({{ report.data.ratio }}×)</dd>
    </template>
    <template v-if="report.data.mode === 'batch'">
      <dt class="text-muted-foreground">Files</dt>
      <dd class="font-mono">{{ report.data.converted }} converted · {{ report.data.skipped }} skipped · {{ report.data.failed }} failed</dd>
    </template>
  </dl>
</template>
