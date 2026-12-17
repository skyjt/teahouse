<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AssistantSource } from '../../../shared/assistant'
import { useAssistantTodosStore } from '../stores/assistant-todos'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ source: AssistantSource }>()
const emit = defineEmits<{ recorded: [source: AssistantSource] }>()
const todos = useAssistantTodosStore()
const saving = ref(false)
const failure = ref('')
const status = computed(() => todos.find(props.source)?.status)
const disabled = computed(() => !!status.value || saving.value || todos.busy)
const label = computed(() => {
  if (saving.value) return tr('保存中…')
  switch (status.value) {
    case 'pending': return tr('已记为待办')
    case 'done': return tr('待办已完成，可在「我的待办」中重开')
    case 'cancelled': return tr('待办已取消，可在「我的待办」中重开')
  }
  return failure.value ? failure.value + ' · ' + tr('重试') : tr('记为待办')
})

watch([() => props.source, status], () => { failure.value = '' })

async function add(): Promise<void> {
  // 用 aria-disabled 保留原位焦点，已完成或取消的事项只能从「我的待办」重开。
  if (disabled.value) return
  const source = props.source
  failure.value = ''
  saving.value = true
  const ok = await todos.act('add', source).catch(() => false)
  saving.value = false
  if (ok && source === props.source) emit('recorded', source)
  if (!ok && source === props.source && !status.value) failure.value = todos.error || tr('保存失败，请重试。')
}
</script>

<template>
  <button type="button" class="todo-action" :class="{ failed: !!failure }" :data-status="status"
    :title="label" :aria-label="label" :aria-description="source.text"
    :aria-busy="saving" :aria-disabled="disabled" @click="add">
    <PantryIcon v-if="saving" name="loader" size="inline" class="spin" />
    <span v-else-if="failure" role="alert" :aria-label="failure">{{ tr('重试') }}</span>
    <PantryIcon v-else-if="status === 'done'" name="check" size="inline" />
    <PantryIcon v-else-if="status === 'cancelled'" name="minus" size="inline" />
    <PantryIcon v-else name="bookmark" size="inline" />
  </button>
</template>

<style scoped>
.todo-action {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  min-height: 32px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-control);
  color: var(--rail-focus);
  background: transparent;
  cursor: pointer;
}
.todo-action[aria-disabled="true"] { cursor: default; color: var(--text-2); }
.todo-action[aria-busy="true"] { cursor: progress; }
.todo-action[data-status="pending"] .pantry-icon { fill: currentColor; color: var(--rail-focus); }
.todo-action.failed { color: var(--danger); background: var(--danger-surface); font-size: var(--font-sm); white-space: nowrap; }
.todo-action[aria-disabled="false"]:hover { background: var(--surface-hover); }
.todo-action:focus-visible { outline: 2px solid var(--rail-focus); outline-offset: -3px; }
</style>
