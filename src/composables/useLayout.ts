import { getCurrentWindow } from '@tauri-apps/api/window'
import { useLocalStorage } from '@vueuse/core'
import type { SplitterPanel } from 'reka-ui'
import { shallowRef } from 'vue'

type Panel = InstanceType<typeof SplitterPanel>

// app-wide layout: side panels are reka splitter panels (the group auto-saves their sizes), the file strip a stored flag
const left = shallowRef<Panel>()
const right = shallowRef<Panel>()
const tray = useLocalStorage('layout:tray', true)

const show = (p: Panel | undefined, on: boolean) => p && (on ? p.expand() : p.collapse())
const toggle = (p?: Panel) => show(p, !!p?.isCollapsed)
// hides every panel around the canvas, or brings them all back once they are all hidden
function focus() {
  const on = !!left.value?.isCollapsed && !!right.value?.isCollapsed && !tray.value
  show(left.value, on)
  show(right.value, on)
  tray.value = on
}
async function fullscreen() {
  const w = getCurrentWindow()
  await w.setFullscreen(!await w.isFullscreen())
}

export const useLayout = () => ({ left, right, tray, toggle, focus, fullscreen })
