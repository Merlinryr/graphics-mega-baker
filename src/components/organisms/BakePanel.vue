<script setup lang="ts">
import { useBaker } from '../../composables/useBaker'
import { Button } from '../atoms/button'
import { NativeSelect, NativeSelectOption } from '../atoms/native-select'
import { Progress } from '../atoms/progress'
import PathField from '../molecules/PathField.vue'
import SchemaForm from '../molecules/SchemaForm.vue'
import ReportView from './ReportView.vue'

const { modules, moduleId, module, options, input, out, status, progress, report, error, busy, canBake, pickInput, pickOut, bake, cancel } = useBaker()
</script>

<template>
  <aside class="flex flex-col gap-5 p-4 bg-card border-r border-border overflow-y-auto">
    <h1 class="text-sm font-semibold tracking-wide">
      Graphics Mega Baker
    </h1>

    <label class="flex flex-col gap-1">
      <span class="text-xs text-muted-foreground">Module</span>
      <NativeSelect v-model="moduleId" :disabled="busy">
        <NativeSelectOption v-for="m in modules" :key="m.id" :value="m.id">
          {{ m.id }}
        </NativeSelectOption>
      </NativeSelect>
    </label>

    <PathField label="Input" :path="input" placeholder="Drop a file or browse" :disabled="busy" @pick="pickInput" />

    <SchemaForm v-if="module" v-model="options" :schema="module.options" :disabled="busy" />

    <PathField label="Output folder" :path="out" placeholder="Choose where to export" :disabled="busy" @pick="pickOut" />

    <div class="flex flex-col gap-3">
      <Button v-if="!busy" :disabled="!canBake" @click="bake">
        Bake
      </Button>
      <Button v-else variant="outline" :disabled="status === 'cancelling'" @click="cancel">
        {{ status === 'cancelling' ? 'Cancelling…' : 'Cancel' }}
      </Button>
      <Progress v-if="busy" :model-value="progress * 100" />
      <p v-if="status === 'cancelled'" class="text-xs text-muted-foreground">
        Cancelled.
      </p>
      <p v-if="status === 'error'" class="text-xs text-destructive break-words">
        {{ error }}
      </p>
      <ReportView v-if="status === 'done' && report" :module-id="moduleId" :report="report" />
    </div>
  </aside>
</template>
