<script setup lang="ts">
import { SplitterGroup, SplitterPanel, SplitterResizeHandle, TooltipProvider } from 'reka-ui'
import { onMounted, ref, watch } from 'vue'
import FrameHud from './components/molecules/FrameHud.vue'
import BakePanel from './components/organisms/BakePanel.vue'
import CommandPalette from './components/organisms/CommandPalette.vue'
import InspectorPanel from './components/organisms/InspectorPanel.vue'
import ModuleContext from './components/organisms/ModuleContext.vue'
import ModuleScreen from './components/organisms/ModuleScreen.vue'
import ModuleTabs from './components/organisms/ModuleTabs.vue'
import { useModules } from './composables/useBaker'
import { useLayout } from './composables/useLayout'

const { moduleId, load } = useModules()
// a tab mounts on first open and then stays alive, hidden, so its state survives tab switches
const opened = ref<string[]>([])
watch(moduleId, (id) => { if (!opened.value.includes(id)) opened.value.push(id) }, { immediate: true })

const { left, right, tray, toggle } = useLayout()
const panelButton = 'grid place-items-center size-7 rounded-sm text-muted-foreground hover:text-foreground hover:bg-muted'

onMounted(load)
</script>

<template>
  <TooltipProvider :delay-duration="300" :skip-delay-duration="150">
  <div class="grid grid-rows-[2.25rem_1fr] grid-cols-[minmax(0,1fr)] w-full max-w-screen h-screen overflow-hidden bg-background text-foreground font-sans text-xs select-none">
    <header class="flex items-stretch bg-card border-b border-border">
      <div class="flex items-center gap-2 px-3 shrink-0 whitespace-nowrap border-r border-border text-sm font-semibold">
        <span class="i-ph-flame-fill size-4 text-primary" />
        <span class="max-xl:hidden">Mega Baker</span>
      </div>
      <ModuleTabs class="min-w-0" />
      <FrameHud class="ml-auto shrink-0 border-l border-border max-lg:hidden" />
      <kbd class="max-lg:ml-auto flex items-center shrink-0 whitespace-nowrap px-2 border-l border-border font-mono text-2xs text-muted-foreground" title="Command palette">Ctrl K</kbd>
      <div class="flex items-center shrink-0 gap-0.5 px-2 border-l border-border">
        <button :class="panelButton" :aria-pressed="!left?.isCollapsed" title="Toggle parameters (Ctrl B)" @click="toggle(left)">
          <span :class="left?.isCollapsed ? 'i-ph-sidebar-simple' : 'i-ph-sidebar-simple-fill'" class="size-4" />
        </button>
        <button :class="panelButton" :aria-pressed="tray" title="Toggle file strip (Ctrl J)" @click="tray = !tray">
          <span :class="tray ? 'i-ph-sidebar-simple-fill' : 'i-ph-sidebar-simple'" class="size-4 -rotate-90" />
        </button>
        <button :class="panelButton" :aria-pressed="!right?.isCollapsed" title="Toggle inspector (Ctrl I)" @click="toggle(right)">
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
    <CommandPalette />
  </div>
  </TooltipProvider>
</template>
