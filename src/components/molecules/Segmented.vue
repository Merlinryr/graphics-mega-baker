<script setup lang="ts" generic="T extends string | number">
defineProps<{ options: { value: T, label: string, title?: string }[], label: string }>()
const model = defineModel<T>({ required: true })
</script>

<template>
  <div class="flex h-6 rounded-sm border border-border overflow-hidden" role="radiogroup" :aria-label="label">
    <button
      v-for="o in options"
      :key="o.value"
      role="radio"
      :aria-checked="model === o.value"
      :title="o.title"
      class="px-2 font-mono text-2xs text-muted-foreground border-r border-border last:border-r-0 hover:text-foreground aria-checked:bg-muted aria-checked:text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
      @click="model = o.value"
    >
      {{ o.label }}
    </button>
  </div>
</template>
