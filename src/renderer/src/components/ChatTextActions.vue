<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import PantryIcon from './PantryIcon.vue'
import { chatTextSurface, selectedChatText } from '../utils/chat-selection'
import { tr } from '../utils/i18n'

const menu = ref<{ text: string; x: number; y: number } | null>(null)
const button = ref<HTMLButtonElement | null>(null)
const failed = ref(false)
let returnFocus: HTMLElement | null = null

function close(): void {
  if (button.value === document.activeElement) returnFocus?.focus({ preventScroll: true })
  returnFocus = null
  menu.value = null
}

function show(surface: HTMLElement, text: string, x: number, y: number, keyboard = false): void {
  const margin = 6, width = 88, height = 34
  failed.value = false
  menu.value = { text, x: Math.max(margin, Math.min(x, window.innerWidth - width - margin)),
    y: y > height + margin * 2 ? y - height - margin : Math.min(y + margin, window.innerHeight - height - margin) }
  if (keyboard) {
    returnFocus = surface
    void nextTick(() => button.value?.focus({ preventScroll: true }))
  }
}

function onMouseUp(event: MouseEvent): void {
  if (event.button !== 0) return
  const surface = chatTextSurface(event.target)
  const text = surface && selectedChatText(surface)
  if (surface && text) show(surface, text, event.clientX, event.clientY)
}

function onKeyUp(event: KeyboardEvent): void {
  if (event.isComposing || !(event.shiftKey || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a'))) return
  const surface = chatTextSurface(event.target)
  const text = surface && selectedChatText(surface)
  if (surface && text) {
    const rect = surface.getBoundingClientRect()
    show(surface, text, rect.left + 8, rect.top)
  }
}

function onContextMenu(event: MouseEvent): void {
  const surface = chatTextSurface(event.target)
  if (!surface) return
  const text = selectedChatText(surface) || (surface.hasAttribute('data-copy-message') ? surface.textContent : '')
  if (!text) return
  event.preventDefault()
  event.stopPropagation()
  const keyboard = event.button === 0
  const rect = surface.getBoundingClientRect()
  show(surface, text, keyboard ? rect.left + 8 : event.clientX, keyboard ? rect.top : event.clientY, keyboard)
}

async function copy(): Promise<void> {
  const active = menu.value
  if (!active) return
  try {
    await navigator.clipboard.writeText(active.text)
    if (menu.value === active) close()
  } catch { if (menu.value === active) failed.value = true }
}

watch(() => !!menu.value, (open, _, cleanup) => {
  if (!open) return
  function outside(event: PointerEvent): void {
    if (!(event.target instanceof Node && button.value?.contains(event.target))) close()
  }
  function key(event: KeyboardEvent): void {
    if (event.key === 'Escape' || event.target !== button.value) close()
  }
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('keydown', key)
  document.addEventListener('wheel', close, { capture: true, passive: true })
  window.addEventListener('resize', close)
  window.addEventListener('blur', close)
  cleanup(() => {
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('keydown', key)
    document.removeEventListener('wheel', close, true)
    window.removeEventListener('resize', close)
    window.removeEventListener('blur', close)
  })
})
defineExpose({ onMouseUp, onKeyUp, onContextMenu, close })
</script>

<template>
  <Teleport to="body">
    <div v-if="menu" class="chat-copy-popup" :style="{ left: menu.x + 'px', top: menu.y + 'px' }">
      <button ref="button" type="button" @mousedown.prevent @click.stop="copy"><PantryIcon name="copy" :size="15" />{{ tr('复制') }}</button>
      <span v-if="failed" role="alert">{{ tr('复制失败，请重试。') }}</span>
    </div>
  </Teleport>
</template>

<style scoped>
.chat-copy-popup { position: fixed; z-index: 80; width: 88px; padding: 2px; border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--material-strong); box-shadow: var(--shadow-float); }
.chat-copy-popup button { display: flex; align-items: center; justify-content: center; gap: 7px; width: 100%; height: 28px; border: 0; border-radius: 5px; background: transparent; color: var(--text-1); font: inherit; cursor: pointer; }
.chat-copy-popup button:hover { background: var(--surface-hover); }
.chat-copy-popup [role='alert'] { display: block; padding: 4px; color: var(--danger); font-size: var(--font-xs); }
</style>

<style>
.chat ::selection { background-color: #2457a1; color: #fff; }
html[data-theme='dark'] .chat ::selection { background-color: #9dc9ff; color: #10243d; }
@media (forced-colors: active) {
  html .chat ::selection, html[data-theme] .chat ::selection { background-color: Highlight; color: HighlightText; }
}
</style>
