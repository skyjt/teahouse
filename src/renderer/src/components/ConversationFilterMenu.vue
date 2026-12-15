<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { conversationFilters, nextConversationFilter, type ConversationFilter } from '../utils/conversation-list'
import { isPlainEscape } from '../utils/escape'
import { tr } from '../utils/i18n'
import { isImeCompositionKey } from '../utils/ime'
import { useMenuDismiss } from '../utils/use-menu-dismiss'
import PantryIcon from './PantryIcon.vue'

const filter = defineModel<ConversationFilter>({ required: true })
const props = defineProps<{ counts?: { unread: number; drafts: number } }>()
const emit = defineEmits<{ focusQuery: []; focusList: [] }>()
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const open = ref(false)
useMenuDismiss(root, open)

const choices = computed(() => {
  const unread = props.counts?.unread ?? 0
  const drafts = props.counts?.drafts ?? 0
  return {
    all: { label: tr('全部'), title: tr('全部会话'), count: 0 },
    unread: { label: tr('未读'), title: tr('未读会话（{0}）', { 0: unread }), count: unread },
    drafts: { label: tr('草稿'), title: tr('有草稿的会话（{0}）', { 0: drafts }), count: drafts }
  }
})
const title = computed(() => tr('会话筛选') + ' · ' + choices.value[filter.value].title)

function focusFilter(): boolean {
  trigger.value?.focus()
  return !!trigger.value
}
defineExpose({ focusFilter })

function choose(key: ConversationFilter): void {
  filter.value = key
  open.value = false
  focusFilter()
}

function focusChoice(key: ConversationFilter): void {
  root.value?.querySelector<HTMLButtonElement>(`[data-filter="${key}"]`)?.focus()
}

function toggleMenu(): void {
  open.value = !open.value
  if (open.value) void nextTick(() => focusChoice(filter.value))
}

function onKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || isImeCompositionKey(event, false)) return
  if (event.key === 'Tab') {
    open.value = false
    return
  }
  if (event.shiftKey) return
  const key = event.key
  if (isPlainEscape(event) && (open.value || filter.value !== 'all')) {
    event.preventDefault()
    choose(open.value ? filter.value : 'all')
    return
  }
  // 保留搜索框 ↕ 筛选 ↕ 列表，以及在筛选按钮上用左右键直接切换。
  if (!open.value && (key === 'ArrowDown' || key === 'ArrowUp')) {
    event.preventDefault()
    if (key === 'ArrowDown') emit('focusList')
    else emit('focusQuery')
    return
  }
  if (!(event.target instanceof HTMLButtonElement)) return
  const next = nextConversationFilter(event.target.dataset.filter ?? filter.value, key, open.value)
  if (!next) return
  event.preventDefault()
  if (open.value) focusChoice(next)
  else choose(next)
}
</script>

<template>
  <div ref="root" class="conversation-filters" @keydown="onKey">
    <button ref="trigger" type="button" class="icon-control filter-trigger" :class="{ filtered: filter !== 'all' }"
      aria-haspopup="menu" :aria-expanded="open" :aria-label="title" :title="title" @click="toggleMenu">
      <PantryIcon name="filter" :size="filter === 'all' ? 20 : 16" />
      <span v-if="filter !== 'all'">{{ choices[filter].label }}</span>
    </button>
    <div v-if="open" class="filter-menu" role="menu" :aria-label="tr('会话筛选')">
      <button v-for="key in conversationFilters" :key="key" :data-filter="key"
        type="button" role="menuitemradio" tabindex="-1" :aria-checked="filter === key"
        :aria-label="choices[key].title" @click="choose(key)">
        <PantryIcon v-if="filter === key" name="check" :size="16" />
        <span>{{ choices[key].label }}</span>
        <small v-if="choices[key].count">{{ choices[key].count > 99 ? '99+' : choices[key].count }}</small>
      </button>
    </div>
  </div>
</template>

<style scoped>
.conversation-filters { position: relative; display: flex; }
.filter-trigger.filtered {
  display: inline-flex;
  align-items: center;
  width: auto;
  padding-inline: 6px;
  gap: 3px;
  color: var(--primary-hover);
  background: var(--surface-selected);
  font-size: 12px;
  font-weight: 600;
}
.filter-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 10;
  width: 156px;
  padding: 5px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--material-strong);
  box-shadow: var(--shadow-float);
}
.filter-menu button {
  display: grid;
  align-items: center;
  grid-template-columns: 16px 1fr auto;
  gap: 8px;
  width: 100%;
  min-height: 36px;
  padding: 0 10px;
  font: inherit;
  text-align: start;
  color: var(--text-1);
  background: transparent;
  border: 0;
  border-radius: var(--radius-control);
  cursor: pointer;
}
.filter-menu span { grid-column: 2; }
.filter-menu small { font-size: var(--font-xs); font-variant-numeric: tabular-nums; }
.filter-menu [aria-checked="true"] { color: var(--primary-hover); font-weight: 600; }
.filter-menu button:hover { background: var(--surface-hover); }
</style>
