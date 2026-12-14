<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { bytes as fmt } from '../../utils/format'
import type { Pixels } from '../../utils/pixels'
import { ktx2Levels, ktx2Thumbnail } from '../../utils/ktx2'
import { baseName, previewKind } from '../../utils/preview'
import ModelPreview from './ModelPreview.vue'
import PixelCanvas from './PixelCanvas.vue'

// `still`: no live 3D view (strips of models would exhaust WebGPU contexts); `fill`: the canvas view, full resolution
const props = defineProps<{ url: string, path: string, bytes?: number, still?: boolean, fill?: boolean }>()
const kind = computed(() => previewKind(props.path))
const status = shallowRef<'loading' | 'ready' | 'none' | 'error'>('loading')
const src = shallowRef('')
const text = shallowRef('')
const pixels = shallowRef<Pixels>()
const free = () => src.value.startsWith('blob:') && URL.revokeObjectURL(src.value)

// fetched with no-store and shown from a blob, so a re-bake over the same file shows the new bytes
watch(() => [props.url, kind.value, props.still] as const, async ([url, k, still]) => {
  free()
  src.value = text.value = ''
  pixels.value = undefined
  if (k === 'file' || (k === 'model' && still)) return void (status.value = 'none')
  // a .gltf loads its buffers next to it, so it keeps its real URL
  if (k === 'model' && /\.gltf$/i.test(props.path)) return void (src.value = url, status.value = 'ready')
  status.value = 'loading'
  try {
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) throw new Error(`${res.status}`)
    if (k === 'ktx2' && props.fill) {
      const p = (await ktx2Levels(new Uint8Array(await res.arrayBuffer())))?.[0]?.[0]
      if (url !== props.url) return
      pixels.value = p
      return void (status.value = p ? 'ready' : 'none')
    }
    const blob = k === 'ktx2' ? await ktx2Thumbnail(new Uint8Array(await res.arrayBuffer())) : k === 'text' ? undefined : await res.blob()
    const t = k === 'text' ? (await res.text()).slice(0, 4000) : ''
    if (url !== props.url) return
    if (k === 'text') text.value = t
    else if (blob) src.value = URL.createObjectURL(blob)
    status.value = blob || t ? 'ready' : 'none'
  }
  catch {
    if (url === props.url) status.value = 'error'
  }
}, { immediate: true })
onBeforeUnmount(free)
</script>

<template>
  <figure class="flex flex-col gap-1 min-w-0 m-0" :class="fill && 'h-full min-h-0'">
    <div class="relative grid place-items-center bg-checker overflow-hidden" :class="fill ? 'flex-1 min-h-0' : 'aspect-square rounded-sm border border-border'">
      <ModelPreview v-if="kind === 'model' && status === 'ready'" :url="src" class="size-full" />
      <PixelCanvas v-else-if="pixels" :pixels="pixels" class="max-w-full max-h-full object-contain" />
      <img v-else-if="src" :src="src" :alt="path" class="max-w-full max-h-full object-contain [image-rendering:pixelated]">
      <pre v-else-if="text" class="self-stretch justify-self-stretch m-0 p-2 bg-background font-mono leading-tight text-muted-foreground whitespace-pre-wrap break-all" :class="fill ? 'overflow-auto text-2xs select-text' : 'overflow-hidden text-[10px]'">{{ text }}</pre>
      <span v-else :class="{ loading: 'i-ph-circle-notch animate-spin', error: 'i-ph-warning-circle text-destructive', none: kind === 'model' ? 'i-ph-cube' : 'i-ph-file', ready: 'i-ph-file' }[status]" class="size-7 text-muted-foreground opacity-70" />
      <span v-if="!fill" class="absolute right-1 top-1 px-1 rounded-sm bg-card/80 font-mono text-[10px] uppercase text-muted-foreground">{{ path.split('.').pop() }}</span>
    </div>
    <figcaption v-if="!fill" class="flex gap-2 font-mono text-2xs">
      <span class="truncate" :title="path">{{ baseName(path) }}</span>
      <span v-if="bytes != null" class="ml-auto shrink-0 text-muted-foreground">{{ fmt(bytes) }}</span>
    </figcaption>
  </figure>
</template>
