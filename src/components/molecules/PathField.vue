<script setup lang="ts">
import { Button } from '../atoms/button'

defineProps<{ label: string, path: string, placeholder: string, disabled?: boolean }>()
defineEmits<{ pick: [] }>()
</script>

<template>
  <div class="flex flex-col gap-1">
    <span class="text-xs text-muted-foreground">{{ label }}</span>
    <div class="flex gap-2">
      <span class="flex-1 min-w-0 h-8 px-2 leading-8 rounded-md border border-input text-xs font-mono truncate" :class="path ? 'text-foreground' : 'text-muted-foreground'" :title="path">
        {{ path || placeholder }}
      </span>
      <Button variant="outline" size="sm" :disabled="disabled" @click="$emit('pick')">
        Browse
      </Button>
    </div>
  </div>
</template>
