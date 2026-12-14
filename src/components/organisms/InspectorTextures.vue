<script setup lang="ts">
import type { Report } from '../../composables/useModel'
import { computed } from 'vue'
import { useModel } from '../../composables/useModel'
import { usePreviews } from '../../composables/usePreviews'
import { bytes } from '../../utils/format'

const { report } = useModel()
const textures = computed(() => report.value!.textures as Report[])
const previews = usePreviews()
</script>

<template>
  <div class="p-3">
    <p v-if="!textures.length" class="text-muted-foreground">No textures</p>
    <ul class="grid grid-cols-2 gap-2">
      <li v-for="(t, i) in textures" :key="i" class="flex flex-col rounded-md overflow-hidden border border-border bg-background">
        <img v-if="previews[i]" :src="previews[i]" class="aspect-square w-full object-contain bg-checker" alt="">
        <span v-else class="aspect-square w-full grid place-items-center bg-checker text-muted-foreground" title="No preview">
          <span class="i-ph-image-broken size-6" />
        </span>
        <span class="min-w-0 flex flex-col p-1.5 font-mono text-2xs">
          <span class="truncate" :title="t.name || t.uri">{{ t.name || t.uri || `#${i}` }}</span>
          <span class="text-muted-foreground">{{ t.width ?? '?' }}×{{ t.height ?? '?' }} · {{ t.mime.split('/')[1] ?? '?' }}</span>
          <span class="text-muted-foreground">{{ bytes(t.bytes) }} · {{ bytes(t.gpu_bytes) }} GPU</span>
          <span class="truncate text-muted-foreground" :title="t.slots.join(', ')">{{ t.slots.join(', ') || 'unused' }}</span>
        </span>
      </li>
    </ul>
  </div>
</template>
