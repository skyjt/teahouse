<script setup lang="ts">
import { computed, onActivated, onDeactivated, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { AssistantHabit, AssistantHabitRequest, AssistantSource } from '../../../shared/assistant'
import { useAssistantStore } from '../stores/assistant'
import { useChatStore } from '../stores/chat'
import { tr } from '../utils/i18n'
import { separatorTime } from '../utils/time'
import AssistantHabits from './AssistantHabits.vue'
import AssistantMemories from './AssistantMemories.vue'

defineProps<{
  conversationName: (id: string) => string
  sourceTitle: (source: AssistantSource) => string
  locateFailed: boolean
}>()
const emit = defineEmits<{ locate: [source: AssistantSource]; retry: []; reset: []; settings: [] }>()
const assistant = useAssistantStore()
const chat = useChatStore()
const showingHabits = ref(false)
const active = ref(true)
const settings = computed(() => assistant.settings)
const visible = computed(() => showingHabits.value && active.value && settings.value.enabled)
const items = shallowRef<AssistantHabit[]>([])
const busy = ref(false)
const error = ref('')
let version = 0

function errorMessage(code: string): string {
  if (code === 'temporary') return tr('临时存储下无法使用表达习惯')
  if (code === 'stale' || code === 'excluded') return tr('原话已变化，请刷新后再试')
  return tr('无法读写表达习惯，请检查本机存储')
}

async function run(request: AssistantHabitRequest): Promise<void> {
  if (!visible.value || busy.value) return
  const current = ++version
  busy.value = true
  error.value = ''
  emit('reset')
  try {
    const reply = await window.pantry.assistantHabits(request)
    if (version !== current) return
    if (reply.ok) {
      items.value = reply.value.filter(item => item.convId !== chat.pendingRemoval?.convId &&
        !settings.value.excluded.includes(item.convId))
    } else {
      if (reply.error === 'stale' || reply.error === 'excluded' || reply.error === 'temporary') items.value = []
      error.value = errorMessage(reply.error)
    }
  } catch {
    if (version === current) error.value = errorMessage('storage')
  } finally {
    if (version === current) busy.value = false
  }
}

// 只在当前页回查原话。身份切换、撤回和排除时先移除旧内容，迟到的结果不能覆盖当前页。
function refresh(): void {
  version++
  busy.value = false
  items.value = []
  error.value = ''
  if (visible.value) void run({ action: 'list' })
}
watch([visible, () => settings.value.revision, () => chat.selfId, () => chat.pendingRemoval?.convId],
  refresh, { flush: 'sync' })
const stop = window.pantry.onAssistantHabitsChanged(refresh)
onActivated(() => { active.value = true })
onDeactivated(() => { active.value = false })
onUnmounted(() => { version++; stop() })
</script>

<template>
  <section class="memory-page">
    <nav :aria-label="tr('个人记忆')">
      <button type="button" data-memory="messages" :aria-current="!showingHabits || undefined"
        @click="showingHabits = false; emit('reset')">{{ tr('记住的消息') }}</button>
      <button type="button" data-memory="habits" :aria-current="showingHabits || undefined"
        @click="showingHabits = true">{{ tr('表达习惯') }}</button>
    </nav>
    <AssistantHabits v-if="showingHabits" :items="items" :busy="busy" :error="error"
      :learning="settings.learnStyle" :manual="settings.replyStyle !== 'auto'"
      :source-title="source => separatorTime(source.ts)" :conversation-name="conversationName" :locate-failed="locateFailed"
      @act="run" @locate="emit('locate', $event)" @settings="emit('settings')" @retry="refresh" />
    <AssistantMemories v-else :source-title="sourceTitle" :conversation-name="conversationName"
      :locate-failed="locateFailed" @locate="emit('locate', $event)" @retry="emit('retry')" />
  </section>
</template>

<style scoped>
.memory-page {
  display: flex; flex: 1; flex-direction: column; min-height: 0; min-width: 0;
  width: min(688px, 100% - 64px); margin-inline: auto;
}
nav { display: flex; gap: 22px; flex: none; padding-top: 6px; border-bottom: 1px solid var(--line); }
nav button {
  padding: 10px 1px; background: transparent; border: 0; border-bottom: 2px solid transparent;
  font: inherit; color: var(--text-2); cursor: pointer;
}
nav button:hover, nav button[aria-current] { color: var(--primary-hover); }
nav button[aria-current] { border-color: var(--primary); font-weight: 600; }
.assistant-habits { margin-top: 10px; }
@media (max-width: 900px), (max-height: 570px) {
  .memory-page { width: min(688px, 100% - 36px); }
}
</style>
