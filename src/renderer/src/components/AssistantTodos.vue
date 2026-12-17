<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import type { AssistantProgress, AssistantSource, AssistantTodo, AssistantTodoStatus } from '../../../shared/assistant'
import { useAssistantTodosStore } from '../stores/assistant-todos'
import { progressLabel } from '../utils/assistant-recap'
import { tr } from '../utils/i18n'
import { isImeCompositionKey } from '../utils/ime'
import { separatorTime } from '../utils/time'
import PantryIcon from './PantryIcon.vue'
import AssistantWorkTimeline from './AssistantWorkTimeline.vue'

defineProps<{
  sourceTitle: (source: AssistantSource, progress?: AssistantProgress) => string
  locateFailed: boolean
}>()
const emit = defineEmits<{ locate: [source: AssistantSource]; retry: [] }>()
const todos = useAssistantTodosStore()
const status = ref<AssistantTodoStatus>('pending')
const filters = computed(() => [
  { status: 'pending', label: tr('待处理'), empty: tr('暂无待处理事项') },
  { status: 'done', label: tr('已完成'), empty: tr('暂无已完成事项') },
  { status: 'cancelled', label: tr('已取消'), empty: tr('暂无已取消事项') }
] as const)
const empty = computed(() => filters.value.find(item => item.status === status.value)?.empty)
const visible = computed(() => todos.items.filter(item => item.status === status.value))
const root = ref<HTMLElement>()

function focusFilter(): void {
  root.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
}
onMounted(focusFilter)

function onFilterKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || isImeCompositionKey(event, false) ||
    event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  const buttons = (event.currentTarget as HTMLElement).querySelectorAll('button')
  const index = Array.from(buttons).indexOf(event.target as HTMLButtonElement)
  const offset = event.key === 'ArrowLeft' ? -1 : 1
  const next = buttons[(index + offset + buttons.length) % buttons.length]
  next.focus()
  next.click()
}

async function change(item: AssistantTodo, action: AssistantTodoStatus, index: number): Promise<void> {
  if (todos.busy) return
  const previous = status.value
  await todos.act(action, item.source)
  await nextTick()
  // 操作后原按钮随条目移出。只在焦点丢失时接续，不打断用户切换筛选或页面。
  if (!root.value?.isConnected || previous !== status.value || document.activeElement !== document.body) return
  const rows = root.value.querySelectorAll<HTMLButtonElement>('.todo-source')
  if (rows.length) rows[Math.min(index, rows.length - 1)].focus()
  else focusFilter()
}
</script>

<template>
  <section ref="root" class="assistant-todos" :aria-label="tr('我的待办')">
    <div class="filters choice-group" role="group" :aria-label="tr('我的待办')" @keydown="onFilterKey">
      <button v-for="filter in filters" :key="filter.status" type="button" :data-status="filter.status"
        :aria-pressed="status === filter.status" @click="status = filter.status">{{ filter.label }}</button>
    </div>
    <div v-if="todos.error || locateFailed" class="notice" role="status">
      {{ todos.error || tr('无法定位这条记录，请刷新结果后再试。') }}
      <button type="button" class="retry" :disabled="todos.busy" @click="emit('retry')">{{ tr('重试') }}</button>
    </div>
    <div :key="status" class="todo-list" :aria-busy="todos.busy">
      <div v-if="!visible.length && !todos.error && !locateFailed" class="pane-empty" role="status">
        <p v-if="todos.busy">{{ tr('加载中') }}</p>
        <template v-else>
          <strong>{{ empty }}</strong>
          <p v-if="status === 'pending'">{{ tr('在聊天回顾或盘点结果中点「记为待办」，就能在这里跟进。') }}</p>
        </template>
      </div>
      <article v-for="(item, index) in visible" :key="item.source.msgId" class="todo-item">
        <button type="button" class="todo-source" :title="tr('查看原消息')" @click="emit('locate', item.source)">
          <span>
            <small>
              <strong v-if="item.progress && !item.latest && status === 'pending'">{{ progressLabel(item.progress, item.source.sender) }}</strong>
              {{ sourceTitle(item.source, item.latest || status !== 'pending' ? undefined : item.progress) }}
            </small>
            <span class="quote">{{ item.source.text }}</span>
          </span>
          <PantryIcon name="chevron-right" size="inline" />
        </button>
        <AssistantWorkTimeline v-if="item.work" :thread="item.work" chat-name="" embedded @locate="emit('locate', $event)" />
        <button v-else-if="item.latest" type="button" class="todo-latest"
          :title="tr('查看原消息')" @click="emit('locate', item.latest)">
          <span>
            <small>{{ tr('聊天进展') }} ·
              <strong v-if="item.progress">{{ progressLabel(item.progress, item.latest.sender) }}</strong>
              <template v-if="item.progress === 'done' || item.progress === 'cancelled'">{{ item.latest.sender }} · </template>
              {{ separatorTime(item.latest.ts) }}</small>
            <span class="quote">{{ item.latest.text }}</span>
          </span>
          <PantryIcon name="chevron-right" size="inline" />
        </button>
        <div class="todo-actions">
          <template v-if="item.status === 'pending'">
            <button type="button" data-action="done" :disabled="todos.busy" @click="change(item, 'done', index)">
              <PantryIcon name="check" size="inline" />{{ tr('完成') }}
            </button>
            <button type="button" data-action="cancelled" :disabled="todos.busy" @click="change(item, 'cancelled', index)">
              {{ tr('取消') }}
            </button>
          </template>
          <button v-else type="button" data-action="pending" :disabled="todos.busy" @click="change(item, 'pending', index)">
            {{ tr('重开') }}
          </button>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.assistant-todos, .todo-list {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.assistant-todos { width: min(688px, 100% - 64px); margin-inline: auto; }
.filters { flex-wrap: wrap; padding-block: 18px 10px; }
.filters button { flex: none; padding-inline: 14px; }
.todo-list { overflow-y: auto; overscroll-behavior: contain; }
.todo-item { padding-block: 10px; }
.todo-item + .todo-item { border-top: 1px solid var(--line); }
.todo-item button, .notice button {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 5px 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
button:disabled { cursor: default; color: var(--text-3); }
button:focus-visible { outline-offset: -2px; }
button:hover:not(:disabled, [aria-pressed="true"]) { background: var(--surface-hover); }
.todo-item .todo-source, .todo-item .todo-latest { width: 100%; line-height: 1.6; color: var(--text-3); }
.todo-source > span, .todo-latest > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
small { display: block; font-size: var(--font-sm); }
.quote { white-space: pre-wrap; font-size: var(--chat-font-size, 15px); color: var(--text-1); }
.todo-item .todo-latest { background: var(--bg-list); margin-top: 3px; }
.todo-latest .quote { color: var(--text-2); font-size: var(--font-md); }
.todo-item strong { color: var(--primary-hover); font-weight: 500; margin-inline-end: 5px; }
.todo-actions, .notice { display: flex; align-items: center; font-size: var(--font-sm); gap: 6px; }
.todo-actions { margin-top: 5px; color: var(--text-2); }
.notice { color: var(--danger); overflow-wrap: anywhere; }
.notice button, .todo-actions button:first-child:enabled { color: var(--primary-hover); }
.notice button { flex: none; }
@media (max-width: 900px), (max-height: 570px) {
  .assistant-todos { width: min(688px, 100% - 36px); }
  .filters { padding-block: 10px 4px; }
  .filters button { padding-inline: 10px; }
  .todo-item { padding-block: 6px; }
}
</style>
