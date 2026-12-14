<script setup lang="ts">
import { ref } from 'vue'
import { Button } from '../atoms/button'
import { Input } from '../atoms/input'
import { NativeSelect, NativeSelectOption } from '../atoms/native-select'

defineProps<{ presets: string[], disabled?: boolean }>()
const emit = defineEmits<{ apply: [name: string], save: [name: string] }>()
const name = ref('')
</script>

<template>
  <div class="flex gap-1">
    <NativeSelect class="h-7 py-0 pl-2 pr-7 text-xs" model-value="" :disabled="disabled || !presets.length" aria-label="Load preset" @update:model-value="emit('apply', $event as string)">
      <NativeSelectOption value="" disabled>
        {{ presets.length ? 'Preset…' : 'No presets' }}
      </NativeSelectOption>
      <NativeSelectOption v-for="p in presets" :key="p" :value="p">
        {{ p }}
      </NativeSelectOption>
    </NativeSelect>
    <Input v-model="name" class="h-7 min-w-0 flex-1 text-xs" placeholder="name" :disabled="disabled" aria-label="Preset name" />
    <Button variant="outline" size="icon-xs" class="size-7" :disabled="disabled || !/^[\w-]+$/.test(name)" aria-label="Save preset" title="Save preset" @click="emit('save', name)">
      <span class="i-ph-floppy-disk size-4" />
    </Button>
  </div>
</template>
