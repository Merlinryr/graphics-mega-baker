<script setup lang="ts">
import type { Pixels } from '../../utils/pixels'
import { computed, ref } from 'vue'
import PixelCanvas from './PixelCanvas.vue'

/** `under` fills the view; `over`, when given, covers it right of a draggable divider. `zoom` 0 fits. */
const props = defineProps<{ under: Pixels, over?: Pixels, zoom: number }>()
const split = ref(0.5)
const box = ref<HTMLElement>()
const size = computed(() => props.zoom ? { width: `${props.under.width * props.zoom}px`, height: `${props.under.height * props.zoom}px` } : { width: '100%', height: '100%' })

function drag(e: PointerEvent) {
  if (!props.over || !(e.buttons & 1) || !box.value) return
  const r = box.value.getBoundingClientRect()
  split.value = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
}
</script>

<template>
  <div class="size-full overflow-auto bg-checker">
    <div ref="box" class="relative m-auto touch-none" :class="over && 'cursor-ew-resize'" :style="size" @pointerdown="drag" @pointermove="drag">
      <PixelCanvas :pixels="under" class="absolute inset-0 size-full object-contain" />
      <template v-if="over">
        <PixelCanvas :pixels="over" class="absolute inset-0 size-full object-contain" :style="{ clipPath: `inset(0 0 0 ${split * 100}%)` }" />
        <div class="absolute inset-y-0 w-px bg-primary pointer-events-none" :style="{ left: `${split * 100}%` }">
          <span class="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 grid place-items-center size-5 rounded-full bg-primary text-primary-foreground">
            <span class="i-ph-arrows-horizontal size-3" />
          </span>
        </div>
      </template>
    </div>
  </div>
</template>
