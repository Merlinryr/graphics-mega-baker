<script setup lang="ts">
defineProps<{ label: string, value: string | number, hint?: string, tone?: 'good' | 'bad' }>()
</script>

<template>
  <div class="flex flex-col gap-0.5 min-w-0 px-3 py-2 rounded-md border border-border bg-card">
    <span class="text-2xs uppercase tracking-wider text-muted-foreground truncate">{{ label }}</span>
    <span class="font-mono text-sm truncate" :class="{ 'text-primary': tone === 'good', 'text-destructive': tone === 'bad' }">{{ value }}</span>
    <span v-if="hint" class="text-2xs text-muted-foreground truncate">{{ hint }}</span>
  </div>
</template>
