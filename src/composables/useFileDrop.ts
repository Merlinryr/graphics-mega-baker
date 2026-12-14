import { getCurrentWebview } from '@tauri-apps/api/webview'
import { onBeforeUnmount, onMounted, ref } from 'vue'

/** OS file drops: Tauri gives real paths, HTML5 drag-and-drop does not. */
export function useFileDrop(onDrop: (path: string) => void) {
  const dragging = ref(false)
  let off: (() => void) | undefined
  onMounted(async () => {
    off = await getCurrentWebview().onDragDropEvent(({ payload: p }) => {
      dragging.value = p.type === 'enter' || p.type === 'over'
      if (p.type === 'drop' && p.paths[0]) onDrop(p.paths[0])
    })
  })
  onBeforeUnmount(() => off?.())
  return dragging
}
