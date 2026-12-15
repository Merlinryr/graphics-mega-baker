<script setup lang="ts">
import { Button } from '../atoms/button'

defineProps<{ path: string, placeholder: string, disabled?: boolean, folder?: boolean }>()
defineEmits<{ pick: [], pickFolder: [] }>()
</script>

<template>
  <div class="flex gap-1">
    <button type="button" class="flex-1 min-w-0 h-7 px-2 text-left rounded-sm border border-input bg-background font-mono text-2xs truncate hover:border-ring disabled:opacity-50 outline-none focus-visible:ring-1 focus-visible:ring-ring" :class="path ? 'text-foreground' : 'text-muted-foreground'" :title="path || placeholder" :disabled="disabled" @click="$emit('pick')">
      {{ path || placeholder }}
    </button>
    <Button variant="outline" size="icon-xs" class="size-7" :disabled="disabled" aria-label="Browse" title="Browse" @click="$emit('pick')">
      <span class="i-ph-folder-open size-4" />
    </Button>
    <Button v-if="folder" variant="outline" size="icon-xs" class="size-7" :disabled="disabled" aria-label="Browse folder" title="Browse folder" @click="$emit('pickFolder')">
      <span class="i-ph-folders size-4" />
    </Button>
  </div>
</template>
