<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { isPlainEscape } from '../utils/escape'
import { tr } from '../utils/i18n'
import { useMenuDismiss } from '../utils/use-menu-dismiss'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ ip?: string }>()
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const open = ref(false)
const feedback = ref('')
useMenuDismiss(root, open)

function close(): void {
  open.value = false
  trigger.value?.focus({ preventScroll: true })
}

async function move(step: 1 | -1): Promise<void> {
  if (!open.value) feedback.value = ''
  open.value = true
  await nextTick()
  const items = Array.from(panel.value?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])
  if (!items.length) return
  const current = items.findIndex(item => item === document.activeElement)
  const next = current === -1 ? (step > 0 ? 0 : items.length - 1) : (current + step + items.length) % items.length
  items[next].focus({ preventScroll: true })
}

function onKey(event: KeyboardEvent): void {
  if (open.value && isPlainEscape(event)) {
    event.preventDefault()
    event.stopPropagation()
    close()
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    void move(event.key === 'ArrowDown' ? 1 : -1)
  }
}

async function copyAddress(): Promise<void> {
  if (!props.ip) return
  try {
    await navigator.clipboard.writeText(props.ip)
    feedback.value = tr('已复制')
  } catch {
    feedback.value = tr('复制失败')
  }
}
</script>

<template>
  <div ref="root" class="more" @keydown="onKey">
    <button ref="trigger" type="button" class="icon-control more-button"
      :aria-expanded="open" :aria-label="tr('更多操作')" :title="tr('更多操作')"
      @click="open ? close() : move(1)">
      <PantryIcon name="more" :size="22" />
    </button>
    <div v-show="open" ref="panel" class="more-panel" role="group" :aria-label="tr('更多操作')">
      <slot :close="close" />
      <button v-if="ip" type="button" :title="tr('复制 IP 地址')" @click="copyAddress">
        <PantryIcon name="copy" />
        <span class="ip">{{ ip }}<small role="status">{{ feedback || tr('复制 IP 地址') }}</small></span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.more { position: relative; display: flex; }
.more-panel {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 10;
  min-width: 164px;
  width: max-content;
  max-width: 260px;
  padding: 5px;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--shadow-float);
}
.more-panel :deep(button) {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 36px;
  padding: 7px 10px;
  color: var(--text-1);
  background: transparent;
  border: 0;
  border-radius: var(--radius-control);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.more-panel :deep(button:hover) { background: var(--surface-hover); }
.more-panel :deep(button:is(:disabled, [aria-disabled='true'])) { color: var(--text-3); cursor: default; }
.ip { font-variant-numeric: tabular-nums; }
.ip small { display: block; margin-top: 2px; color: var(--text-2); font-size: var(--font-xs); }
</style>
