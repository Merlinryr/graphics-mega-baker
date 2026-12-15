<script setup lang="ts">
import { computed } from 'vue'
import { useBaker, useModules, VIEWER } from '../../composables/useBaker'
import { useFileDrop } from '../../composables/useFileDrop'
import ModuleCanvas from './ModuleCanvas.vue'
import ViewportCanvas from './ViewportCanvas.vue'

const { id, input, accepts, module, example, setInput, pickInput } = useBaker()
const { moduleId } = useModules()
const active = computed(() => moduleId.value === id)
// every tab listens to the window's drops; only the open one takes them
const drag = useFileDrop((path) => { if (active.value) void setInput(path) })
const dragging = computed(() => active.value && drag.value)
// an empty screen is one big input box: a click anywhere but on a control browses
const browsable = computed(() => !input.value && !example.value && !!accepts.value.length && !module.value?.editor)
function browse(e: MouseEvent) {
  if (browsable.value && !(e.target as Element).closest('button, input, select, textarea, label, a, [role]')) void pickInput()
}
</script>

<template>
  <ModuleCanvas v-if="id !== VIEWER" :class="[dragging && 'outline-2 outline-ring -outline-offset-2', browsable && 'cursor-pointer']" @click="browse" />
  <ViewportCanvas v-else :class="browsable && 'cursor-pointer'" :dragging="dragging" @click="browse" />
</template>
