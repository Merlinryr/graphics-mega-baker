<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'
import { useModules, VIEWER } from '../../composables/useBaker'
import { useLayout } from '../../composables/useLayout'
import { moduleIcon } from '../../utils/moduleUi'

const { modules, moduleId } = useModules()
const { left, right, tray, toggle, focus, fullscreen } = useLayout()
const dialog = ref<HTMLDialogElement>()
const query = ref('')
const index = ref(0)

interface Command { id: string, label: string, keys?: string, icon: string, run: () => void }
const tabs = computed(() => [VIEWER, ...modules.value.map(m => m.id)])
const step = (d: number) => { const l = tabs.value; moduleId.value = l[(l.indexOf(moduleId.value) + d + l.length) % l.length] }
const commands = computed<Command[]>(() => [
  ...tabs.value.map((id, i) => ({ id, label: id === VIEWER ? 'glTF Report' : id, keys: i < 9 ? `Alt+${i + 1}` : undefined, icon: moduleIcon(id), run: () => { moduleId.value = id } })),
  { id: 'next', label: 'Next tool', keys: 'Ctrl+Tab', icon: 'i-ph-arrow-right', run: () => step(1) },
  { id: 'prev', label: 'Previous tool', keys: 'Ctrl+Shift+Tab', icon: 'i-ph-arrow-left', run: () => step(-1) },
  { id: 'left', label: 'Toggle parameters panel', keys: 'Ctrl+B', icon: 'i-ph-sidebar-simple', run: () => toggle(left.value) },
  { id: 'right', label: 'Toggle inspector', keys: 'Ctrl+I', icon: 'i-ph-sidebar-simple', run: () => toggle(right.value) },
  { id: 'tray', label: 'Toggle file strip', keys: 'Ctrl+J', icon: 'i-ph-sidebar-simple', run: () => { tray.value = !tray.value } },
  { id: 'focus', label: 'Focus canvas (hide all panels)', keys: 'Ctrl+Shift+F', icon: 'i-ph-corners-out', run: focus },
  { id: 'fullscreen', label: 'Toggle fullscreen', keys: 'F11', icon: 'i-ph-frame-corners', run: () => void fullscreen() },
])
const shown = computed(() => commands.value.filter(c => `${c.label} ${c.id}`.toLowerCase().includes(query.value.trim().toLowerCase())))
watch(query, () => { index.value = 0 })

async function open() {
  query.value = ''
  dialog.value?.showModal()
  await nextTick()
  dialog.value?.querySelector('input')?.focus()
}
function choose(c?: Command) {
  dialog.value?.close()
  c?.run()
}
function nav(e: KeyboardEvent) {
  const n = shown.value.length
  if (e.key === 'ArrowDown') index.value = (index.value + 1) % n
  else if (e.key === 'ArrowUp') index.value = (index.value - 1 + n) % n
  else if (e.key === 'Enter') choose(shown.value[index.value])
  else return
  e.preventDefault()
}

// digits by physical key so Alt+1…9 work on AZERTY; AltGr arrives as Ctrl+Alt and matches nothing
const combo = (e: KeyboardEvent) => [(e.ctrlKey || e.metaKey) && 'Ctrl', e.shiftKey && 'Shift', e.altKey && 'Alt', /^Digit\d$/.test(e.code) ? e.code.slice(5) : e.key.length === 1 ? e.key.toUpperCase() : e.key].filter(Boolean).join('+')
const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]')
useEventListener('keydown', (e: KeyboardEvent) => {
  const k = combo(e)
  if (k === 'Ctrl+K') { e.preventDefault(); void open(); return }
  if (dialog.value?.open || (typing(e) && !k.startsWith('Ctrl') && k !== 'F11')) return
  const c = commands.value.find(c => c.keys === k)
  if (c) { e.preventDefault(); c.run() }
})
</script>

<template>
  <dialog ref="dialog" class="m-auto mt-[15vh] w-md p-0 rounded-md border border-border bg-card text-foreground backdrop:bg-black/50" aria-label="Command palette" @click.self="choose()">
    <div class="flex items-center gap-2 px-3 h-9 border-b border-border">
      <span class="i-ph-magnifying-glass size-4 text-muted-foreground" />
      <input v-model="query" class="flex-1 bg-transparent outline-none text-xs" placeholder="Jump to a tool or run a command" aria-label="Command" @keydown="nav">
      <kbd class="font-mono text-2xs text-muted-foreground">esc</kbd>
    </div>
    <ul class="max-h-80 overflow-y-auto py-1" role="listbox">
      <li
        v-for="(c, i) in shown"
        :key="c.id"
        role="option"
        :aria-selected="i === index"
        class="flex items-center gap-2 px-3 h-8 cursor-pointer text-xs aria-selected:bg-muted"
        @mousemove="index = i"
        @click="choose(c)"
      >
        <span :class="c.icon" class="size-4 text-muted-foreground" />
        {{ c.label }}
        <span class="ml-auto font-mono text-2xs text-muted-foreground">{{ c.keys?.replaceAll('+', ' ') }}</span>
      </li>
      <li v-if="!shown.length" class="px-3 h-8 leading-8 text-muted-foreground">No match</li>
    </ul>
  </dialog>
</template>
