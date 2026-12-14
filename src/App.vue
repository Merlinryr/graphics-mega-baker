<script setup lang="ts">
import { convertFileSrc } from '@tauri-apps/api/core'
import { computed, onMounted } from 'vue'
import BakePanel from './components/organisms/BakePanel.vue'
import ViewportCanvas from './components/organisms/ViewportCanvas.vue'
import { useBaker } from './composables/useBaker'
import { useFileDrop } from './composables/useFileDrop'

const { input, busy, load } = useBaker()
const dragging = useFileDrop((path) => { if (!busy.value) input.value = path })
const url = computed(() => /\.(glb|gltf)$/i.test(input.value) ? convertFileSrc(input.value) : '')

onMounted(load)
</script>

<template>
  <div class="grid grid-cols-[18rem_1fr] h-screen bg-background text-foreground font-sans select-none">
    <BakePanel />
    <ViewportCanvas :url="url" :dragging="dragging" />
  </div>
</template>
