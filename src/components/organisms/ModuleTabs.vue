<script setup lang="ts">
import { TabsIndicator, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { computed } from 'vue'
import { useModules, VIEWER } from '../../composables/useBaker'
import { moduleIcon } from '../../utils/moduleUi'

const { modules, moduleId } = useModules()
const tabs = computed(() => [{ id: VIEWER, label: 'glTF Report' }, ...modules.value.map(m => ({ id: m.id, label: m.id }))])
</script>

<template>
  <TabsRoot v-model="moduleId" activation-mode="manual" class="min-w-0 h-full">
    <TabsList class="relative flex h-full overflow-x-auto" aria-label="Modules">
      <TabsTrigger
        v-for="(m, i) in tabs"
        :key="m.id"
        :value="m.id"
        class="tab gap-2"
        :title="i < 9 ? `${m.label} (Alt ${i + 1})` : m.label"
      >
        <span :class="moduleIcon(m.id)" class="size-4" />
        <span v-if="m.id === moduleId">{{ m.label }}</span>
      </TabsTrigger>
      <TabsIndicator class="absolute top-0 left-0 h-0.5 bg-primary transition-transform" style="width: var(--reka-tabs-indicator-size); transform: translateX(var(--reka-tabs-indicator-position))" />
    </TabsList>
  </TabsRoot>
</template>
