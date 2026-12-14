<script setup lang="ts">
import { computed } from 'vue'
import { type Field, fields, type JsonSchema } from '../../utils/schema'
import { Input } from '../atoms/input'
import { NativeSelect, NativeSelectOption } from '../atoms/native-select'
import { NumberField } from '../atoms/number-field'
import { Slider } from '../atoms/slider'
import { Switch } from '../atoms/switch'
import { Tooltip } from '../atoms/tooltip'
import Segmented from './Segmented.vue'

// Leva/Tweakpane-style rows: name on the left (hover for help, double-click to reset), the fittest control on the right.
const props = defineProps<{ schema: JsonSchema, disabled?: boolean }>()
const model = defineModel<Record<string, unknown>>({ required: true })
const list = computed(() => fields(props.schema))
// shortcut: short bounded ranges get a slider, wide ones (e.g. pixel sizes) a scrub field; upgrade to a log slider when needed
const slider = (f: Field) => f.min != null && f.max != null && f.max - f.min <= 64
// few short options read faster side by side; the rest go in a select
const segmented = (f: Field) => (f.options?.length ?? 0) <= 3 && f.options!.join('').length <= 12
const range = (f: Field) => f.kind === 'enum'
  ? f.options!.join(' · ')
  : [f.kind, f.min != null || f.max != null ? `${f.min ?? '−∞'}–${f.max ?? '∞'}` : ''].filter(Boolean).join(' · ')
const shown = (v: unknown) => v === '' ? 'empty' : String(v)

function set(key: string, value: unknown) {
  if (!props.disabled) model.value = { ...model.value, [key]: value }
}
</script>

<template>
  <fieldset class="grid grid-cols-[minmax(0,6.5rem)_1fr] items-center gap-x-2 gap-y-1" :disabled="disabled">
    <template v-for="f in list" :key="f.key">
      <Tooltip>
        <span class="truncate cursor-help text-muted-foreground hover:text-foreground" :class="model[f.key] !== f.default && 'text-foreground'" @dblclick="set(f.key, f.default)">{{ f.key }}</span>
        <template #content>
          <p class="flex items-baseline gap-2">
            <span class="font-mono text-foreground">{{ f.key }}</span>
            <span class="font-mono text-2xs text-muted-foreground">{{ range(f) }}</span>
          </p>
          <p v-if="f.description" class="text-muted-foreground">
            <template v-for="(part, i) in f.description.split('`')" :key="i">
              <code v-if="i % 2" class="font-mono text-foreground">{{ part }}</code><template v-else>{{ part }}</template>
            </template>
          </p>
          <p v-if="f.default !== undefined">
            Recommended <code class="px-1 rounded-sm bg-muted font-mono">{{ shown(f.default) }}</code>
          </p>
          <p class="text-2xs text-muted-foreground">Double-click the name to reset.</p>
        </template>
      </Tooltip>

      <Switch v-if="f.kind === 'boolean'" class="justify-self-start" :aria-label="f.key" :disabled="disabled" :model-value="Boolean(model[f.key])" @update:model-value="set(f.key, $event)" />
      <Segmented v-else-if="f.kind === 'enum' && segmented(f)" class="w-full *:flex-1" :label="f.key" :options="f.options!.map(o => ({ value: String(o), label: String(o) }))" :model-value="String(model[f.key])" @update:model-value="set(f.key, $event)" />
      <NativeSelect v-else-if="f.kind === 'enum'" class="h-6 py-0 pl-2 pr-7 text-xs" :aria-label="f.key" :disabled="disabled" :model-value="model[f.key] as string" @update:model-value="set(f.key, $event)">
        <NativeSelectOption v-for="o in f.options" :key="String(o)" :value="o as string">
          {{ o }}
        </NativeSelectOption>
      </NativeSelect>
      <div v-else-if="(f.kind === 'integer' || f.kind === 'number') && slider(f)" class="flex items-center gap-2">
        <Slider class="flex-1" :aria-label="f.key" :min="f.min!" :max="f.max!" :step="f.step" :disabled="disabled" :model-value="model[f.key] as number" @update:model-value="set(f.key, $event)" />
        <NumberField class="w-12! shrink-0" :aria-label="f.key" :min="f.min" :max="f.max" :step="f.step" :disabled="disabled" :model-value="model[f.key] as number" @update:model-value="set(f.key, $event)" />
      </div>
      <NumberField v-else-if="f.kind === 'integer' || f.kind === 'number'" :aria-label="f.key" :min="f.min" :max="f.max" :step="f.step" :disabled="disabled" :model-value="model[f.key] as number" @update:model-value="set(f.key, $event)" />
      <Input v-else class="h-6 px-1.5 rounded-sm font-mono text-xs md:text-xs" :aria-label="f.key" :disabled="disabled" :placeholder="f.default === '' ? 'empty' : undefined" :model-value="model[f.key] as string" @update:model-value="set(f.key, $event)" />
    </template>
  </fieldset>
</template>
