<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref } from 'vue'
import type { AssistantSource } from '../../../shared/assistant'
import { useAssistantMemoriesStore } from '../stores/assistant-memories'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{
  conversationName: (id: string) => string
  sourceTitle: (source: AssistantSource) => string
  locateFailed: boolean
}>()
const emit = defineEmits<{ locate: [source: AssistantSource]; retry: [] }>()
const memories = useAssistantMemoriesStore()
const root = ref<HTMLElement>()
const filter = ref('')
const forgotten = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
const visible = computed(() => {
  const query = filter.value.trim().toLowerCase()
  if (!query) return memories.items
  return memories.items.filter(({ source }) => source.text.toLowerCase().includes(query) ||
    props.conversationName(source.convId).toLowerCase().includes(query))
})

function focusFilter(): void {
  root.value?.querySelector('input')?.focus({ preventScroll: true })
}

function clearFeedback(): void {
  clearTimeout(timer)
  forgotten.value = false
}

onMounted(focusFilter)
onActivated(focusFilter)
onDeactivated(clearFeedback)
onUnmounted(clearFeedback)

async function forget(source: AssistantSource, index: number): Promise<void> {
  if (memories.busy) return
  clearFeedback()
  if (!await memories.act('forget', source)) return
  await nextTick()
  if (!root.value?.isConnected) return
  forgotten.value = true
  timer = setTimeout(clearFeedback, 2400)
  // 删除按钮随条目消失，只接续已经丢失的焦点。
  if (document.activeElement !== document.body) return
  const rows = root.value.querySelectorAll<HTMLButtonElement>('.memory-source')
  if (rows.length) rows[Math.min(index, rows.length - 1)].focus()
  else focusFilter()
}
</script>

<template>
  <section ref="root" class="assistant-memories" :aria-label="tr('个人记忆')">
    <label class="memory-filter">
      <PantryIcon name="search" size="inline" />
      <input v-model="filter" type="search" :placeholder="tr('搜索原话或聊天名称')" :aria-label="tr('搜索原话或聊天名称')" />
    </label>
    <div class="hint" role="status">
      <span v-if="forgotten" class="success">{{ tr('已忘记，原消息仍在聊天中。') }}</span>
      <template v-else-if="memories.error || locateFailed">
        <span class="notice">{{ memories.error || tr('无法定位这条记录，请刷新结果后再试。') }}</span>
        <button type="button" class="retry" :disabled="memories.busy" :title="tr('重试读取记忆')" @click="emit('retry')">{{ tr('重试') }}</button>
      </template>
      <template v-else>{{ tr('查找聊天时，助手会优先参考相关的记忆。') }}</template>
    </div>
    <div class="memory-list" :aria-busy="memories.busy">
      <div v-if="!visible.length && !memories.error && !locateFailed" class="pane-empty" role="status">
        <p v-if="memories.busy">{{ tr('加载中') }}</p>
        <strong v-else-if="memories.items.length">{{ tr('没有匹配的记忆') }}</strong>
        <template v-else>
          <strong>{{ tr('还没有记住的消息') }}</strong>
          <p>{{ tr('在聊天中右键点击文字消息，选择「记住这条」。') }}</p>
        </template>
      </div>
      <article v-for="({ source }, index) in visible" :key="source.msgId" class="memory-item">
        <button type="button" class="memory-source" :title="tr('查看原消息')" @click="clearFeedback(); emit('locate', source)">
          <span>
            <small>{{ sourceTitle(source) }}</small>
            <span class="quote">{{ source.text }}</span>
          </span>
          <PantryIcon name="chevron-right" size="inline" />
        </button>
        <button type="button" data-action="forget" :aria-disabled="memories.busy" :aria-description="source.text"
          :title="tr('仅从记忆中移除，保留聊天记录和待办')"
          @click="forget(source, index)">{{ tr('忘记') }}</button>
      </article>
    </div>
  </section>
</template>

<style scoped>
.assistant-memories, .memory-list {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.memory-filter, .hint, .memory-item, button { display: flex; align-items: center; gap: 6px; }
.memory-filter {
  margin-block: 18px 6px;
  padding: 8px 10px;
  color: var(--text-3);
  background: var(--surface-hover);
  border-radius: var(--radius-control);
}
.memory-filter:focus-within { box-shadow: 0 0 0 1px var(--primary); }
input { width: 100%; min-width: 0; padding: 0; border: 0; outline: none; background: transparent; color: var(--text-1); font: inherit; }
input::placeholder { color: var(--text-placeholder); }
.hint { min-height: 32px; color: var(--text-2); font-size: var(--font-sm); overflow-wrap: anywhere; }
.notice { color: var(--danger); }
.success, .retry { color: var(--primary-hover); }
.memory-list { overflow-y: auto; overscroll-behavior: contain; }
.memory-item { padding-block: 10px; }
.memory-item + .memory-item { border-top: 1px solid var(--line); }
button {
  flex: none;
  min-height: 32px;
  padding: 5px 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--text-2);
  font: inherit;
  font-size: var(--font-sm);
  text-align: start;
  cursor: pointer;
}
button:disabled, button[aria-disabled="true"] { cursor: default; color: var(--text-3); }
button:focus-visible { outline-offset: -2px; }
button:hover:not(:disabled, [aria-disabled="true"]) { background: var(--surface-hover); }
.memory-source { flex: 1; min-width: 0; line-height: 1.6; color: var(--text-3); }
.memory-source > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
small { display: block; font-size: var(--font-sm); }
.quote { white-space: pre-wrap; font-size: var(--chat-font-size, 15px); color: var(--text-1); }
@media (max-width: 900px), (max-height: 570px) {
  .memory-filter { margin-block: 10px 4px; }
  .memory-item { padding-block: 6px; }
}
</style>
