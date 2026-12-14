<script setup lang="ts">
defineProps<{ icon: string, title: string }>()
</script>

<template>
  <section class="flex flex-col border-b border-border">
    <h2 class="sticky top-0 z-1 flex items-center gap-2 h-8 px-3 bg-card text-2xs font-medium uppercase tracking-wider text-muted-foreground">
      <span :class="icon" class="size-3.5" />
      {{ title }}
      <span class="ml-auto flex items-center gap-1 normal-case tracking-normal"><slot name="actions" /></span>
    </h2>
    <div class="flex flex-col gap-3 px-3 pb-3">
      <slot />
    </div>
  </section>
</template>
