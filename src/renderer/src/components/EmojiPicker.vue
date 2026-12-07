<script setup lang="ts">
import { defineAsyncComponent, nextTick, ref, watch } from 'vue'
import { isPlainEscape } from '../utils/escape'
import { tr } from '../utils/i18n'
import type { PickerSection } from '../utils/emoji-picker'
import PantryIcon from './PantryIcon.vue'

const EmojiPanel = defineAsyncComponent(() => import('./EmojiPanel.vue'))
const props = defineProps<{ open: boolean; disabled: boolean; stickerEnabled: boolean; composing?: boolean; sections?: PickerSection[] }>()
const emit = defineEmits<{ 'update:open': [open: boolean]; select: [token: string]; sticker: [id: string] }>()
const scope = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
watch(() => props.disabled, disabled => { if (disabled) emit('update:open', false) })
watch(() => props.open, (open, _, onCleanup) => {
  if (!open) return
  function outside(event: MouseEvent): void {
    if (event.target instanceof Node && !scope.value?.contains(event.target)) emit('update:open', false)
  }
  function escape(event: KeyboardEvent): void {
    if (!isPlainEscape(event, props.composing) || document.querySelector('[aria-modal="true"]')) return
    event.preventDefault()
    event.stopPropagation()
    const restore = scope.value?.contains(document.activeElement)
    emit('update:open', false)
    if (restore) void nextTick(() => trigger.value?.focus())
  }
  document.addEventListener('mousedown', outside)
  document.addEventListener('keydown', escape, true)
  onCleanup(() => {
    document.removeEventListener('mousedown', outside)
    document.removeEventListener('keydown', escape, true)
  })
})
</script>
<template>
  <span ref="scope" class="emoji-scope">
    <button ref="trigger" class="icon-control tool" type="button" :title="tr('表情')" :aria-label="tr('表情')"
      :aria-expanded="open" aria-haspopup="dialog" :disabled="disabled"
      @mousedown.prevent @click="emit('update:open', !open)"><PantryIcon name="smile" size="action" /></button>
    <EmojiPanel v-if="open && !disabled" :sections="sections" :sticker-enabled="stickerEnabled"
      @select="emit('select', $event)" @sticker="emit('sticker', $event)" />
  </span>
</template>
<style scoped>
.emoji-scope { display: inline-grid; place-items: center; }
.tool[aria-expanded="true"] { background: var(--surface-selected); color: var(--primary-hover); }
</style>
