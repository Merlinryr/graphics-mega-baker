<script setup lang="ts">
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { computed, ref } from 'vue'
import { useBaker, VIEWER } from '../../composables/useBaker'
import { useLayout } from '../../composables/useLayout'
import { useModel } from '../../composables/useModel'
import InspectorDebug from './InspectorDebug.vue'
import InspectorMetadata from './InspectorMetadata.vue'
import InspectorScript from './InspectorScript.vue'
import InspectorTextures from './InspectorTextures.vue'
import InspectorValidation from './InspectorValidation.vue'
import ReportView from './ReportView.vue'

const baker = useBaker()
const viewer = baker.id === VIEWER
// only the viewer tab owns a glTF model
const model = viewer ? useModel() : undefined
const status = computed(() => model?.status.value ?? 'empty')
const report = computed(() => model?.report.value)
const error = computed(() => model?.error.value)
const { right, toggle } = useLayout()
const tab = ref(viewer ? 'metadata' : 'bake')
const baked = computed(() => baker.status.value === 'done' && !!baker.report.value)
const issues = computed(() => report.value ? report.value.errors.length + report.value.warnings.length : 0)
const gltfTabs = [
  { id: 'textures', icon: 'i-ph-image', title: 'Textures' },
  { id: 'metadata', icon: 'i-ph-list-magnifying-glass', title: 'Metadata' },
  { id: 'validation', icon: 'i-ph-seal-check', title: 'Validation' },
  { id: 'script', icon: 'i-ph-code', title: 'Script' },
]
const tabs = computed(() => viewer
  ? gltfTabs.map(t => t.id === 'validation' && report.value?.errors.length ? { ...t, icon: 'i-ph-x-circle text-destructive' } : t)
  : [{ id: 'bake', icon: 'i-ph-chart-bar', title: 'Report' }, { id: 'debug', icon: baker.status.value === 'error' ? 'i-ph-bug text-destructive' : 'i-ph-bug', title: 'Debug' }])
</script>

<template>
  <TabsRoot v-model="tab" class="grid grid-rows-[2rem_1fr] h-full bg-card">
    <TabsList class="flex border-b border-border overflow-x-auto" aria-label="Inspector">
      <!-- pointerdown runs before reka activates the tab: pressing the open tab again hides the inspector -->
      <TabsTrigger v-for="t in tabs" :key="t.id" :value="t.id" class="tab shrink-0 px-2.5" @pointerdown="tab === t.id && toggle(right)">
        <span :class="t.icon" class="size-3.5" />
        {{ t.title }}
        <span v-if="t.id === 'validation' && issues" class="font-mono text-2xs text-muted-foreground">{{ issues }}</span>
      </TabsTrigger>
    </TabsList>

    <div class="min-h-0 overflow-y-auto">
      <template v-if="!viewer">
        <TabsContent value="bake" class="p-3">
          <ReportView v-if="baked" :module-id="baker.id" :report="baker.report.value!" />
          <p v-else class="flex flex-col items-center gap-2 py-16 px-6 text-center text-muted-foreground">
            <span class="i-ph-chart-bar size-8 opacity-50" />
            {{ baker.error.value || 'Bake to see the report.' }}
          </p>
        </TabsContent>
        <TabsContent value="debug"><InspectorDebug /></TabsContent>
      </template>
      <template v-else-if="status === 'ready'">
        <TabsContent value="textures"><InspectorTextures /></TabsContent>
        <TabsContent value="metadata"><InspectorMetadata /></TabsContent>
        <TabsContent value="validation"><InspectorValidation /></TabsContent>
        <TabsContent value="script" class="h-full"><InspectorScript /></TabsContent>
      </template>
      <p v-else class="flex flex-col items-center gap-2 py-16 px-6 text-center" :class="[status === 'error' ? 'text-destructive' : 'text-muted-foreground', status === 'empty' && 'cursor-pointer hover:text-foreground']" @click="status === 'empty' && baker.pickInput()">
        <span :class="{ empty: 'i-ph-cube', loading: 'i-ph-circle-notch animate-spin', error: 'i-ph-warning-circle' }[status]" class="size-8 opacity-50" />
        {{ { empty: 'Drop a .gltf or .glb to inspect it', loading: 'Inspecting…', error }[status] }}
      </p>
    </div>
  </TabsRoot>
</template>
