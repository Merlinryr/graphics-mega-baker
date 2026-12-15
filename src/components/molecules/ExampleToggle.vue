<script setup lang="ts">
import { useBaker } from '../../composables/useBaker'

const { example } = useBaker()
</script>

<template>
  <button class="flex items-center gap-1 px-2 py-0.5 rounded-sm border border-border text-2xs hover:text-foreground" :aria-pressed="example" @click="example = !example">
    <span :class="example ? 'i-ph-eye-slash' : 'i-ph-eye'" class="size-3.5" />{{ example ? 'Hide example' : 'Show example' }}
  </button>
</template>
