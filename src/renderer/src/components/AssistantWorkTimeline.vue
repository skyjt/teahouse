<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AssistantSource, AssistantWorkThread } from '../../../shared/assistant'
import { workLabel } from '../utils/assistant-work'
import { tr } from '../utils/i18n'
import { separatorTime } from '../utils/time'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{
  thread: AssistantWorkThread
  chatName: string
  embedded?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ locate: [source: AssistantSource] }>()
const expandedFor = ref<string>()
// 待办已单独展示首条原话和定位入口。
const events = computed(() => props.embedded ? props.thread.events.slice(1) : props.thread.events)
const expanded = computed(() => events.value.length > 1 &&
  expandedFor.value === props.thread.events[0].source.msgId)
const latest = computed(() => events.value.at(-1))
const visible = computed(() => expanded.value ? events.value : events.value.slice(-1))
const heading = computed(() => {
  if (props.embedded) return tr('聊天进展')
  if (expanded.value) return props.chatName
  return props.thread.title || props.thread.events[0].source.text
})

function byline(source: AssistantSource): string {
  // 展开时会话名在过程标题里，待办中则在主消息上。私聊名可能附带通讯录备注。
  const chat = props.embedded || expanded.value ? '' : props.chatName
  const named = source.convId.startsWith('single:') && (chat === source.sender || chat.startsWith(source.sender + ' · '))
  return [chat, named ? '' : source.sender, separatorTime(source.ts)].filter(Boolean).join(' · ')
}
</script>

<template>
  <section v-if="latest" class="work-timeline" :aria-label="tr('聊天进展')">
    <button v-if="events.length > 1" type="button" class="work-toggle"
      :aria-expanded="expanded" :disabled="disabled"
      @click="expandedFor = expanded ? undefined : thread.events[0].source.msgId">
      <span class="truncate">{{ heading }}</span>
      {{ expanded ? tr('收起过程') : tr('查看过程（{0}）', { 0: events.length }) }}
      <PantryIcon :name="expanded ? 'chevron-up' : 'chevron-down'" size="inline" />
    </button>
    <ol :class="{ expanded }">
      <li v-for="event in visible" :key="event.source.msgId">
        <button type="button" class="work-source" :data-kind="event.kind"
          :class="{ 'work-latest': event === latest, 'todo-latest': embedded && event === latest }"
          :title="tr('查看原消息')" :disabled="disabled" @click="emit('locate', event.source)">
          <span>
            <small><strong>{{ workLabel(event.kind) }}</strong> {{ byline(event.source) }}</small>
            <span class="quote">{{ event.source.text }}{{ event.source.truncated ? '…' : '' }}</span>
          </span>
          <PantryIcon name="chevron-right" size="inline" />
        </button>
      </li>
    </ol>
    <small v-if="thread.incomplete" class="partial">{{ tr('仅显示部分记录，请在聊天中核对。') }}</small>
  </section>
</template>

<style scoped>
.work-timeline { min-width: 0; font-size: var(--font-sm); color: var(--text-3); overflow-wrap: anywhere; }
button {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 32px;
  padding: 5px 10px;
  border: 0;
  border-radius: var(--radius-control);
  color: inherit;
  background: transparent;
  font: inherit;
  line-height: 1.6;
  text-align: start;
  cursor: pointer;
}
button > span { flex: 1; min-width: 0; }
button:hover:enabled { background: var(--surface-hover); }
button:focus-visible { outline-offset: -2px; }
button:disabled { cursor: default; }
.work-toggle span { color: var(--text-1); font-size: var(--font-md); font-weight: 500; }
ol { list-style: none; }
.expanded li { position: relative; padding-inline-start: 16px; }
.expanded li::before, .expanded li:not(:last-child)::after {
  content: '';
  position: absolute;
  inset-inline-start: 10px;
  top: calc(5px + .8em);
  width: 1px;
  height: 100%;
  background: var(--control-edge);
}
.expanded li::before {
  width: 7px;
  height: 7px;
  transform: translate(-3px, -3px);
  border-radius: 50%;
}
.expanded li:last-child::before { background: var(--primary); }
small { display: block; font-size: var(--font-sm); }
strong { margin-inline-end: 8px; font-weight: 500; }
.quote { white-space: pre-wrap; font-size: var(--font-md); color: var(--text-2); }
.work-latest .quote { color: var(--text-1); }
.work-latest strong { color: var(--primary-hover); }
[data-kind="conflict"] strong { color: var(--danger); }
.partial { padding: 2px 10px 5px; }
</style>
