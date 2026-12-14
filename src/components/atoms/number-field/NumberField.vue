<script setup lang="ts">
import { ref } from 'vue'
import { clampStep } from '../../../utils/schema'

// Leva-style number: drag sideways to scrub (Shift ×10, Alt ×0.1), click to type, arrows to step, Esc to revert.
const props = defineProps<{ min?: number, max?: number, step: number, disabled?: boolean }>()
const model = defineModel<number>({ required: true })
const el = ref<HTMLInputElement>()
const draft = ref<string>()
const fix = (v: number) => clampStep(v, props)
// wide ranges scrub faster so the whole range fits a comfortable drag
const pxStep = () => props.min != null && props.max != null ? Math.max(props.step, (props.max - props.min) / 400) : props.step
const factor = (e: { shiftKey: boolean, altKey: boolean }) => e.shiftKey ? 10 : e.altKey ? 0.1 : 1

let drag: { x: number, v: number, moved: boolean } | undefined
function down(e: PointerEvent) {
  if (draft.value != null || props.disabled || e.button) return
  e.preventDefault()
  el.value!.setPointerCapture(e.pointerId)
  drag = { x: e.clientX, v: model.value, moved: false }
}
function move(e: PointerEvent) {
  if (!drag) return
  const dx = e.clientX - drag.x
  drag.moved ||= Math.abs(dx) > 3
  if (drag.moved) model.value = fix(drag.v + dx * pxStep() * factor(e))
}
function up() {
  if (drag && !drag.moved) el.value!.focus()
  drag = undefined
}

function commit() {
  const v = Number(draft.value)
  if (draft.value?.trim() && Number.isFinite(v)) model.value = fix(v)
  draft.value = undefined
}
function key(e: KeyboardEvent) {
  if (e.key === 'Enter') el.value!.blur()
  else if (e.key === 'Escape') { draft.value = undefined; el.value!.blur() }
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault()
    model.value = fix(model.value + (e.key === 'ArrowUp' ? 1 : -1) * props.step * factor(e))
    if (draft.value != null) draft.value = String(model.value)
  }
}
</script>

<template>
  <input
    ref="el"
    type="text"
    inputmode="decimal"
    role="spinbutton"
    :aria-valuenow="model"
    :aria-valuemin="min"
    :aria-valuemax="max"
    :disabled="disabled"
    :value="draft ?? model"
    class="h-6 w-full min-w-0 px-1.5 rounded-sm border border-input bg-background font-mono text-xs outline-none focus:border-ring disabled:opacity-50"
    :class="draft == null && !disabled && 'cursor-ew-resize'"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="drag = undefined"
    @focus="draft = String(model); el!.select()"
    @input="draft = ($event.target as HTMLInputElement).value"
    @blur="commit"
    @keydown="key"
  >
</template>
