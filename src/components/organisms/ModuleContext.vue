<script setup lang="ts">
import { provideTab } from '../../composables/useTab'

const props = defineProps<{ id: string }>()
provideTab(props.id)
</script>

<template>
  <div class="contents">
    <slot />
  </div>
</template>
