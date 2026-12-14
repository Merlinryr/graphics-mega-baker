<script setup lang="ts">
import { TooltipContent, TooltipPortal, TooltipRoot, TooltipTrigger } from 'reka-ui'

defineProps<{ side?: 'top' | 'right' | 'bottom' | 'left' }>()
</script>

<template>
  <TooltipRoot>
    <TooltipTrigger as-child>
      <slot />
    </TooltipTrigger>
    <TooltipPortal>
      <TooltipContent :side="side ?? 'right'" :side-offset="8" :collision-padding="8" class="z-50 flex flex-col gap-1 max-w-72 px-2.5 py-2 rounded-sm border border-border bg-card text-foreground font-sans text-xs leading-relaxed select-text">
        <slot name="content" />
      </TooltipContent>
    </TooltipPortal>
  </TooltipRoot>
</template>
