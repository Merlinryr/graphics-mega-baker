<script setup lang="ts">
import { SplitterGroup, SplitterPanel, SplitterResizeHandle, TooltipProvider } from 'reka-ui'
import { onMounted, ref, watch } from 'vue'
import BakePanel from './components/organisms/BakePanel.vue'
import InspectorPanel from './components/organisms/InspectorPanel.vue'
import ModuleContext from './components/organisms/ModuleContext.vue'
import ModuleScreen from './components/organisms/ModuleScreen.vue'
import ModuleTabs from './components/organisms/ModuleTabs.vue'
import { useModules } from './composables/useBaker'

const { moduleId, load } = useModules()
// a tab mounts on first open and then stays alive, hidden, so its state survives tab switches
const opened = ref<string[]>([])
watch(moduleId, (id) => { if (!opened.value.includes(id)) opened.value.push(id) }, { immediate: true })

const left = ref<InstanceType<typeof SplitterPanel>>()
const right = ref<InstanceType<typeof SplitterPanel>>()
const toggle = (p?: InstanceType<typeof SplitterPanel>) => p && (p.isCollapsed ? p.expand() : p.collapse())

onMounted(load)
</script>

<template>
  <TooltipProvider :delay-duration="300" :skip-delay-duration="150">
  <div class="grid grid-rows-[2.25rem_1fr] h-screen bg-background text-foreground font-sans text-xs select-none">
    <header class="flex items-stretch bg-card border-b border-border">
      <div class="flex items-center gap-2 px-3 border-r border-border text-sm font-semibold">
        <span class="i-ph-flame-fill size-4 text-primary" />
        Mega Baker
      </div>
      <ModuleTabs />
      <div class="ml-auto flex items-center gap-0.5 px-2 border-l border-border">
        <button class="grid place-items-center size-7 rounded-sm text-muted-foreground hover:text-foreground hover:bg-muted" :aria-pressed="!left?.isCollapsed" title="Toggle left panel" @click="toggle(left)">
          <span :class="left?.isCollapsed ? 'i-ph-sidebar-simple' : 'i-ph-sidebar-simple-fill'" class="size-4" />
        </button>
        <button class="grid place-items-center size-7 rounded-sm text-muted-foreground hover:text-foreground hover:bg-muted" :aria-pressed="!right?.isCollapsed" title="Toggle inspector" @click="toggle(right)">
          <span :class="right?.isCollapsed ? 'i-ph-sidebar-simple' : 'i-ph-sidebar-simple-fill'" class="size-4 -scale-x-100" />
        </button>
      </div>
    </header>
    <SplitterGroup direction="horizontal" auto-save-id="layout" class="min-h-0">
      <SplitterPanel ref="left" size-unit="px" :default-size="272" :min-size="220" :max-size="480" collapsible :collapsed-size="0">
        <ModuleContext v-for="id in opened" v-show="id === moduleId" :id="id" :key="id">
          <BakePanel />
        </ModuleContext>
      </SplitterPanel>
      <SplitterResizeHandle class="split-handle" />
      <SplitterPanel size-unit="px" :min-size="240" class="flex">
        <ModuleContext v-for="id in opened" v-show="id === moduleId" :id="id" :key="id">
          <ModuleScreen class="flex-1" />
        </ModuleContext>
      </SplitterPanel>
      <SplitterResizeHandle class="split-handle" />
      <SplitterPanel ref="right" size-unit="px" :default-size="384" :min-size="280" :max-size="800" collapsible :collapsed-size="0">
        <ModuleContext v-for="id in opened" v-show="id === moduleId" :id="id" :key="id">
          <InspectorPanel />
        </ModuleContext>
      </SplitterPanel>
    </SplitterGroup>
  </div>
  </TooltipProvider>
</template>
