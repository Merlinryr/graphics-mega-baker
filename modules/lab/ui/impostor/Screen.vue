<script setup lang="ts">
import { convertFileSrc } from '@tauri-apps/api/core'
import { computed, ref } from 'vue'
import NativeSelect from '../../../../src/components/atoms/native-select/NativeSelect.vue'
import NativeSelectOption from '../../../../src/components/atoms/native-select/NativeSelectOption.vue'
import Slider from '../../../../src/components/atoms/slider/Slider.vue'
import Switch from '../../../../src/components/atoms/switch/Switch.vue'
import Segmented from '../../../../src/components/molecules/Segmented.vue'
import ExampleToggle from '../../../../src/components/molecules/ExampleToggle.vue'
import { useBaker } from '../../../../src/composables/useBaker'
import sample from './octim_gnome.glb?url'
import { COUNTS, useImpostorView } from './useImpostorView'

const { report, outUrl, run, input, example } = useBaker()
const files = computed(() => (report.value?.data.files ?? []) as string[])
const file = ref('impostor.glb')
const src = computed(() => files.value.length
  ? { impostor: `${outUrl(files.value.includes(file.value) ? file.value : files.value[0])}?r=${run.value}`, mesh: /\.(glb|gltf)$/i.test(input.value) ? convertFileSrc(input.value) : undefined }
  : example.value ? { impostor: sample } : undefined)
const [canvas, cell, povs] = [ref<HTMLCanvasElement>(), ref<HTMLCanvasElement>(), ref<HTMLCanvasElement>()]
const { s, status, error, stats } = useImpostorView(canvas, cell, povs, src)
const toggles = [['blend', 'blend 3 views'], ['strips', 'silhouette strips'], ['parallax', 'depth parallax']] as const
</script>

<template>
  <main class="grid grid-rows-[2rem_1fr] min-w-0 min-h-0">
    <div class="flex items-center gap-3 px-3 border-b border-border text-muted-foreground">
      <span class="i-ph-cube-focus size-4" />
      <span class="text-2xs font-medium uppercase tracking-wider">Octahedral impostor</span>
      <span class="text-2xs">{{ files.length ? `bake #${run}` : example ? 'example: octim gnome' : '' }}</span>
      <ExampleToggle v-if="!files.length" />
      <Segmented v-if="files.filter(f => f.endsWith('.glb')).length > 1" v-model="file" label="File" :options="[{ value: 'impostor.glb', label: 'full' }, { value: 'impostor_half.glb', label: 'half' }]" class="ml-auto" />
    </div>
    <div class="relative min-h-0">
      <canvas ref="canvas" class="absolute inset-0 size-full touch-none cursor-grab active:cursor-grabbing" />
      <div v-if="!files.length && !example" class="absolute inset-0 grid place-items-center">
        <button class="px-3 py-1.5 rounded-md border border-border bg-muted text-xs" @click="example = true">Show example</button>
      </div>
      <aside class="absolute top-2 left-2 bottom-2 w-52 overflow-y-auto flex flex-col gap-3 p-2.5 rounded-md bg-black/65 text-xs scrollbar-thin">
        <section class="flex flex-col gap-1.5">
          <h3 class="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Shading</h3>
          <label v-for="[k, label] in toggles" :key="k" class="flex items-center gap-2"><Switch v-model="s[k]" />{{ label }}</label>
          <label class="flex items-center gap-2"><input v-model="s.lightColor" type="color" class="size-5 bg-transparent">light color</label>
          <label class="flex items-center gap-2">intensity <Slider v-model="s.intensity" :min="0" :max="4" :step="0.05" aria-label="Light intensity" /></label>
        </section>
        <section class="flex flex-col gap-1.5">
          <h3 class="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Scene</h3>
          <label class="flex items-center gap-2">instances
            <NativeSelect v-model.number="s.count" class="h-6 py-0 text-xs">
              <NativeSelectOption v-for="n in COUNTS" :key="n" :value="n">{{ n.toLocaleString() }}</NativeSelectOption>
            </NativeSelect>
          </label>
          <label class="flex items-center gap-2"><Switch v-model="s.spin" />auto rotate</label>
          <label v-if="src?.mesh" class="flex items-center gap-2"><Switch v-model="s.mesh" />source mesh beside</label>
        </section>
        <section class="flex flex-col gap-1.5">
          <h3 class="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Debug</h3>
          <label class="flex items-center gap-2"><Switch v-model="s.card" />show card</label>
          <label class="flex items-center gap-2"><Switch v-model="s.preview" />nearest view strips</label>
          <canvas v-show="s.preview" ref="cell" width="320" height="320" class="w-full aspect-square rounded bg-[repeating-conic-gradient(#444_0_25%,#333_0_50%)] bg-[length:16px_16px]" />
          <label class="flex items-center gap-2"><Switch v-model="s.pov" />baked POVs</label>
          <canvas v-show="s.pov" ref="povs" width="320" height="320" class="w-full aspect-square rounded bg-black/30" />
        </section>
        <pre class="whitespace-pre-wrap font-mono text-2xs text-muted-foreground">{{ status === 'error' ? error : stats }}</pre>
      </aside>
    </div>
  </main>
</template>
