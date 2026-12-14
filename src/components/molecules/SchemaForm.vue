<script setup lang="ts">
import { computed } from 'vue'
import { fields, type JsonSchema } from '../../utils/schema'
import { Input } from '../atoms/input'
import { NativeSelect, NativeSelectOption } from '../atoms/native-select'
import { Switch } from '../atoms/switch'

const props = defineProps<{ schema: JsonSchema, disabled?: boolean }>()
const model = defineModel<Record<string, unknown>>({ required: true })
const list = computed(() => fields(props.schema))

function set(key: string, value: unknown) {
  model.value = { ...model.value, [key]: value }
}
</script>

<template>
  <fieldset class="flex flex-col gap-3" :disabled="disabled">
    <label v-for="f in list" :key="f.key" class="flex flex-col gap-1" :title="f.description">
      <span class="flex items-center justify-between text-xs text-muted-foreground">
        {{ f.key }}
        <Switch v-if="f.kind === 'boolean'" :model-value="Boolean(model[f.key])" @update:model-value="set(f.key, $event)" />
      </span>
      <NativeSelect v-if="f.kind === 'enum'" :model-value="model[f.key] as string" @update:model-value="set(f.key, $event)">
        <NativeSelectOption v-for="o in f.options" :key="String(o)" :value="o as string">
          {{ o }}
        </NativeSelectOption>
      </NativeSelect>
      <Input
        v-else-if="f.kind === 'integer' || f.kind === 'number'"
        class="h-8 font-mono"
        type="number"
        :min="f.min"
        :max="f.max"
        :step="f.kind === 'integer' ? 1 : 'any'"
        :model-value="model[f.key] as number"
        @update:model-value="set(f.key, Number($event))"
      />
      <Input v-else-if="f.kind === 'string'" class="h-8" :model-value="model[f.key] as string" @update:model-value="set(f.key, $event)" />
    </label>
  </fieldset>
</template>
