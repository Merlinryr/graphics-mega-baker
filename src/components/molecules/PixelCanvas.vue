<script setup lang="ts">
import type { Pixels } from '../../utils/pixels'
import { ref, watchEffect } from 'vue'

const props = defineProps<{ pixels: Pixels }>()
const canvas = ref<HTMLCanvasElement>()
watchEffect(() => {
  const c = canvas.value
  const p = props.pixels
  if (!c) return
  c.width = p.width
  c.height = p.height
  c.getContext('2d')!.putImageData(new ImageData(p.data as ImageDataArray, p.width, p.height), 0, 0)
})
</script>

<template>
  <canvas ref="canvas" class="[image-rendering:pixelated]" />
</template>
