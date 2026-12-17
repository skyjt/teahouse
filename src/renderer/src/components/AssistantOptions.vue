<script setup lang="ts" generic="T extends string">
import { computed, nextTick, ref } from 'vue'
import { isPlainEscape } from '../utils/escape'
import { isImeCompositionKey } from '../utils/ime'
import { useMenuDismiss } from '../utils/use-menu-dismiss'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{
  label: string
  value: T
  options: readonly { value: T; label: string; hint: string }[]
  disabled: boolean
  compact?: boolean
  above?: boolean
}>()
const emit = defineEmits<{ select: [value: T] }>()
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement>()
const open = ref(false)
const selected = computed(() => props.options.find(option => option.value === props.value)?.label)
useMenuDismiss(root, open)

function toggle(): void {
  open.value = !open.value
  if (open.value) void nextTick(() => {
    root.value?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus()
  })
}

function close(): void {
  open.value = false
  trigger.value?.focus()
}

function onKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || isImeCompositionKey(event, false)) return
  if (event.key === 'Tab') {
    if (open.value) close()
    return
  }
  if (isPlainEscape(event) && open.value) {
    event.preventDefault()
    close()
    return
  }
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
  if (!step && (!open.value || !['Home', 'End'].includes(event.key))) return
  event.preventDefault()
  if (!open.value) return toggle()
  const buttons = Array.from(root.value!.querySelectorAll<HTMLButtonElement>('[role="option"]'))
  const index = buttons.indexOf(event.target as HTMLButtonElement)
  const next = step ? (index + step + buttons.length) % buttons.length : event.key === 'Home' ? 0 : buttons.length - 1
  buttons[next]?.focus()
}
</script>

<template>
  <div ref="root" class="options" :class="{ compact, above }" @keydown="onKey">
    <button ref="trigger" type="button" class="trigger" :disabled="disabled" :aria-expanded="open"
      :aria-label="label + ' · ' + selected"
      aria-haspopup="listbox" @click="toggle">
      <slot><span class="truncate">{{ selected }}</span></slot>
      <PantryIcon name="chevron-down" :size="16" />
    </button>
    <div v-if="open" role="listbox" :aria-label="label">
      <button v-for="item in options" :key="item.value" type="button" role="option" tabindex="-1"
        :aria-selected="item.value === value" @click="close(); emit('select', item.value)">
        <span>{{ item.label }}<small>{{ item.hint }}</small></span>
        <PantryIcon v-if="item.value === value" name="check" :size="16" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.options { position: relative; min-width: 0; }
button {
  width: 100%; font: inherit; text-align: left; cursor: pointer;
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  border: 0; border-radius: var(--radius-control); background: transparent; color: var(--text-1);
}
button:disabled { cursor: default; opacity: .6; }
button:focus-visible { outline-offset: -2px; }
.trigger { height: 34px; padding: 0 10px; border: 1px solid var(--control-edge); background: var(--bg-input); }
.trigger:hover, .trigger[aria-expanded="true"] { border-color: var(--primary); }
.trigger svg { color: var(--text-2); }
[role="listbox"] {
  position: absolute; right: 0; top: calc(100% + 4px); z-index: 2;
  width: 100%; max-height: max(100px, min(240px, 100vh - 230px)); overflow-y: auto;
  background: var(--material-strong); border: 1px solid var(--line);
  border-radius: var(--radius-panel); box-shadow: var(--shadow-float); padding: 5px;
}
[role="option"] { padding: 6px 10px; min-height: 48px; }
small { display: block; font-weight: 400; color: var(--text-2); font-size: var(--font-xs); }
[role="option"]:hover, .compact .trigger:hover { background: var(--surface-hover); }
[aria-selected="true"] { background: var(--surface-selected); color: var(--primary-hover); font-weight: 600; }
.compact .trigger { border: none; height: var(--model-height); padding: 0 8px; background: transparent; gap: 10px; }
.compact [role="listbox"] { width: min(340px, 100%); }
.above [role="listbox"] { top: auto; bottom: calc(100% + 4px); max-height: 222px; }
:is(.compact, .above) [role="option"] { min-height: 30px; padding-block: 3px; }
:is(.compact, .above) [role="option"] span { flex: 1; display: flex; justify-content: space-between; align-items: center; gap: 8px; white-space: nowrap; }
:is(.compact, .above) small { min-width: 0; text-align: right; white-space: normal; }
@media (max-height: 550px) {
  .above [role="listbox"] { max-height: 187px; }
  .above [role="option"] { min-height: 25px; padding-block: 2px; }
}
@media (max-width: 580px) {
  .options:not(.compact) button { padding-inline: 6px; font-size: var(--font-sm); }
}
</style>
