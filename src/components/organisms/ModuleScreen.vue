<script setup lang="ts">
import { computed } from 'vue'
import { useBaker, useModules, VIEWER } from '../../composables/useBaker'
import { useFileDrop } from '../../composables/useFileDrop'
import ModuleCanvas from './ModuleCanvas.vue'
import ViewportCanvas from './ViewportCanvas.vue'

const { id, setInput } = useBaker()
const { moduleId } = useModules()
const active = computed(() => moduleId.value === id)
// every tab listens to the window's drops; only the open one takes them
const drag = useFileDrop((path) => { if (active.value) void setInput(path) })
const dragging = computed(() => active.value && drag.value)
</script>

<template>
  <ModuleCanvas v-if="id !== VIEWER" :class="dragging && 'outline-2 outline-ring -outline-offset-2'" />
  <ViewportCanvas v-else :dragging="dragging" />
</template>
