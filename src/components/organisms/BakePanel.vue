<script setup lang="ts">
import { onKeyStroke } from '@vueuse/core'
import { useBaker, useModules } from '../../composables/useBaker'
import { Button } from '../atoms/button'
import { Progress } from '../atoms/progress'
import { Switch } from '../atoms/switch'
import { Tooltip } from '../atoms/tooltip'
import PanelSection from '../molecules/PanelSection.vue'
import PathField from '../molecules/PathField.vue'
import PresetBar from '../molecules/PresetBar.vue'
import SchemaForm from '../molecules/SchemaForm.vue'

const { id, module, accepts, rejected, options, input, out, status, progress, error, busy, canBake, live, presets, pickInput, pickOut, bake, cancel, applyPreset, savePreset } = useBaker()
const { moduleId } = useModules()
onKeyStroke(e => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && moduleId.value === id, (e) => {
  e.preventDefault()
  if (canBake.value) void bake()
})
</script>

<template>
  <aside class="flex flex-col h-full bg-card">
    <div class="flex-1 min-h-0 overflow-y-auto">
      <PanelSection v-if="accepts.length" icon="i-ph-file-arrow-down" title="Source">
        <PathField :path="input" placeholder="Drop a file or browse" :disabled="busy" :folder="accepts.includes('folder')" @pick="pickInput()" @pick-folder="pickInput(true)" />
        <p class="font-mono text-2xs text-muted-foreground">
          accepts {{ accepts.includes('*') ? 'any file' : accepts.join(', ') }}
        </p>
        <p v-if="rejected" role="alert" class="flex gap-1.5 text-destructive break-words">
          <span class="i-ph-warning-circle-fill size-3.5 mt-0.5 shrink-0" /> {{ rejected }}
        </p>
      </PanelSection>
      <PanelSection v-if="module" icon="i-ph-sliders-horizontal" title="Parameters">
        <PresetBar :presets="presets" :disabled="busy" @apply="applyPreset" @save="savePreset" />
        <SchemaForm v-model="options" :schema="module.options" :disabled="busy" />
      </PanelSection>
      <PanelSection v-if="module" icon="i-ph-folder-simple-dashed" title="Output">
        <PathField :path="out" placeholder="Choose where to export" :disabled="busy" @pick="pickOut" />
      </PanelSection>
    </div>

    <footer v-if="module" class="flex flex-col gap-2 p-3 border-t border-border">
      <Tooltip side="top">
        <label class="flex items-center gap-2 text-muted-foreground">
          <Switch v-model="live" />
          <span class="text-foreground">Live</span> re-bake on change
        </label>
        <template #content>
          <p class="text-muted-foreground">Re-bakes 400 ms after any parameter, source or output change, cancelling a bake in flight.</p>
          <p>Recommended <code class="px-1 rounded-sm bg-muted font-mono">off</code> for large inputs</p>
        </template>
      </Tooltip>
      <Button v-if="!busy" :disabled="!canBake" title="Ctrl Enter" @click="bake">
        <span class="i-ph-play-fill size-4" /> Bake
      </Button>
      <Button v-else variant="outline" :disabled="status === 'cancelling'" @click="cancel">
        <span class="i-ph-stop-fill size-4" /> {{ status === 'cancelling' ? 'Cancelling…' : 'Cancel' }}
      </Button>
      <div v-if="busy" class="flex items-center gap-2">
        <Progress class="flex-1" :model-value="progress * 100" />
        <span class="w-9 text-right font-mono text-2xs text-muted-foreground">{{ Math.round(progress * 100) }}%</span>
      </div>
      <p v-if="status === 'done'" class="flex items-center gap-1.5 text-muted-foreground">
        <span class="i-ph-check-circle-fill size-3.5 text-primary" /> Baked
      </p>
      <p v-if="status === 'cancelled'" class="flex items-center gap-1.5 text-muted-foreground">
        <span class="i-ph-prohibit size-3.5" /> Cancelled
      </p>
      <p v-if="status === 'error'" class="flex gap-1.5 text-destructive break-words">
        <span class="i-ph-warning-circle-fill size-3.5 mt-0.5" /> {{ error }}
      </p>
    </footer>
  </aside>
</template>
