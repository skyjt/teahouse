<script setup lang="ts">
import '../styles/choices.css'
import { computed, nextTick, onDeactivated, ref, watch } from 'vue'
import { personalStyles, type AssistantHabit, type AssistantHabitRequest, type AssistantSource, type PersonalStyle } from '../../../shared/assistant'
import { isPlainEscape } from '../utils/escape'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{
  items: AssistantHabit[]
  busy: boolean
  error: string
  learning: boolean
  manual: boolean
  conversationName: (id: string) => string
  sourceTitle: (source: AssistantSource) => string
  locateFailed: boolean
}>()
const emit = defineEmits<{
  act: [request: AssistantHabitRequest]
  locate: [source: AssistantSource]
  settings: []
  retry: []
}>()
const root = ref<HTMLElement>()
const confirmation = ref<HTMLDialogElement>()
const expanded = ref<string>()
const draft = ref<{ convId: string; token: string; style: PersonalStyle }>()
const styles = computed<Record<PersonalStyle, string>>(() => ({
  concise: tr('简短直接'), polite: tr('礼貌周到'), casual: tr('轻松自然'), plain: tr('句末少用句号')
}))
function habitStatus({ applied, suggested, sources }: AssistantHabit): string {
  if (applied) return tr('已采纳 · {0}', { 0: styles.value[applied] })
  if (sources.length < 3) return tr('积累中 · {0}/3 条不同的原话', { 0: sources.length })
  return suggested ? tr('建议 · {0}', { 0: styles.value[suggested] }) : tr('近期表达还不够一致')
}

const rows = computed(() => props.items.map(item => {
  const { convId, token, applied, suggested, sources } = item
  // 主进程只返回去重、核验过的原话。样例更新时，旧选择不能套用到新的建议上。
  const selected = draft.value?.convId === convId && draft.value.token === token ? draft.value.style : undefined
  const choice = props.learning && sources.length >= 3 && suggested ? selected ?? applied ?? suggested : undefined
  const status = habitStatus(item)
  const editing = !!choice && !!selected
  return { item, name: props.conversationName(convId), status, choice, editing, defer: !!choice && !applied }
}))

function toggleEdit(item: AssistantHabit, style: PersonalStyle | undefined): void {
  if (props.busy) return
  draft.value = style ? { convId: item.convId, token: item.token, style } : undefined
  if (style) void nextTick(() => root.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus())
}

function onKey(event: KeyboardEvent): void {
  if (!draft.value || confirmation.value?.open || !isPlainEscape(event)) return
  const button = root.value?.querySelector<HTMLButtonElement>('[data-action="edit"][aria-expanded="true"]')
  if (!button) return
  event.preventDefault()
  draft.value = undefined
  button.focus()
}

function act(request: AssistantHabitRequest): void {
  if (props.busy || (!props.learning && (request.action === 'apply' || request.action === 'defer'))) return
  if (request.action === 'clear') {
    if (!confirmation.value?.open || !props.items.length) return
    confirmation.value.close()
  }
  draft.value = undefined
  emit('act', request)
}

function reset(): void {
  confirmation.value?.close()
  draft.value = undefined
  expanded.value = undefined
}
watch(() => props.learning, reset)
onDeactivated(reset)
</script>

<template>
  <section ref="root" class="assistant-habits" :aria-label="tr('表达习惯')" @keydown="onKey">
    <div v-if="error || locateFailed" class="notice" role="status">
      <span>{{ error || tr('无法定位这条记录，请刷新结果后再试。') }}</span>
      <button type="button" data-action="retry" :disabled="busy" @click="emit('retry')">{{ tr('重试') }}</button>
    </div>
    <div v-if="items.length || (learning && manual)" class="hint">
      <span v-if="!learning">{{ tr('已暂停学习和使用表达习惯。') }}</span>
      <span v-else-if="manual">{{ tr('手动设置的回复习惯优先。切回「贴合对话」后才会使用这里的习惯。') }}</span>
      <span v-else>{{ tr('采纳后只影响「帮我回复」的措辞。') }}</span>
      <button v-if="!learning || manual" type="button" data-action="settings" @click="emit('settings')">{{ tr('助手设置') }}</button>
      <button v-if="items.length" type="button" data-action="clear" :disabled="busy" @click="confirmation?.showModal()">
        {{ tr('清除全部') }}
      </button>
    </div>
    <div class="habit-list" :aria-busy="busy">
      <div v-if="!items.length && !error && !locateFailed" class="pane-empty" role="status">
        <p v-if="busy">{{ tr('加载中') }}</p>
        <template v-else>
          <strong>{{ tr('还没有表达习惯') }}</strong>
          <p v-if="learning">{{ tr('在同一会话中手动输入并发出至少 3 条不同的消息后，助手才可能给出建议。') }}</p>
          <button v-else type="button" data-action="settings" @click="emit('settings')">{{ tr('设置回复习惯') }}</button>
        </template>
      </div>
      <article v-for="{ item, name, status, choice, editing, defer } in rows" :key="item.convId" class="habit-item" :aria-label="name">
        <header>
          <h3 class="truncate" :title="name">{{ name }}</h3>
          <button type="button" data-action="sources" :aria-expanded="expanded === item.convId"
            @click="expanded = expanded === item.convId ? undefined : item.convId">
            {{ tr('原话（{0}）', { 0: item.sources.length }) }}
            <PantryIcon :name="expanded === item.convId ? 'chevron-up' : 'chevron-down'" size="inline" />
          </button>
        </header>
        <div v-if="choice && editing" class="choice-group" role="group" :aria-label="tr('表达习惯')">
          <button v-for="style in personalStyles" :key="style" type="button" :data-style="style"
            :aria-pressed="choice === style" :disabled="busy" @click="draft = { convId: item.convId, token: item.token, style }">
            {{ styles[style] }}
          </button>
        </div>
        <div class="actions">
          <span role="status">{{ status }}</span>
          <button v-if="choice && (!item.applied || editing)" type="button" data-action="apply"
            :disabled="busy || item.applied === choice"
            @click="act({ action: 'apply', convId: item.convId, token: item.token, style: choice })">
            {{ tr('仅用于此会话') }}
          </button>
          <button v-if="choice" type="button" data-action="edit" :aria-expanded="editing" :disabled="busy"
            @click="toggleEdit(item, editing ? undefined : choice)">{{ editing ? tr('取消') : tr('修改') }}</button>
          <button v-if="!editing" type="button" :data-action="defer ? 'defer' : 'forget'" :disabled="busy"
            :title="learning ? tr('清除此会话的习惯和样例，之后重新学习。聊天记录不变。') : tr('清除此会话的习惯和样例，聊天记录不变。')"
            @click="act({ action: defer ? 'defer' : 'forget', convId: item.convId, token: item.token })">
            {{ defer ? tr('暂不采用') : tr('忘记') }}
          </button>
        </div>
        <template v-if="expanded === item.convId">
          <button v-for="source in item.sources" :key="source.msgId" type="button" class="habit-source"
            :title="tr('查看原消息')" @click="emit('locate', source)">
            <span class="quote">{{ source.text }}</span>
            <small>{{ sourceTitle(source) }}</small>
            <PantryIcon name="chevron-right" size="inline" />
          </button>
        </template>
      </article>
    </div>
    <dialog ref="confirmation" class="dialog-panel" aria-modal="true" aria-labelledby="clear-habits-title">
      <h2 id="clear-habits-title" class="pane-title">{{ tr('清除所有会话的表达习惯？') }}</h2>
      <p>{{ tr('已采纳的习惯和学习样例将全部移除，聊天记录不变。') }}</p>
      <footer>
        <button type="button" data-action="cancel-clear" @click="confirmation?.close()">{{ tr('取消') }}</button>
        <button type="button" data-action="confirm-clear" :disabled="busy || !items.length" @click="act({ action: 'clear' })">
          {{ tr('确认清除') }}
        </button>
      </footer>
    </dialog>
  </section>
</template>

<style scoped>
.assistant-habits, .habit-list {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.habit-list { overflow-y: auto; overscroll-behavior: contain; }
.hint, .notice, header, .actions, button, footer {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--text-2);
  font-size: var(--font-sm);
}
.hint, .notice, .actions, .choice-group { flex-wrap: wrap; overflow-wrap: anywhere; }
.hint > span, .notice > span { flex: 1 1 15em; }
.actions > span { margin-inline-end: auto; }
.habit-item { padding-block: 10px; }
.habit-item + .habit-item { border-top: 1px solid var(--line); }
header { justify-content: space-between; }
h3 { color: var(--text-1); font-size: var(--font-md); font-weight: 600; }
.choice-group { margin-block: 4px; }
.choice-group > button { flex: none; }
button {
  flex: none;
  min-height: 32px;
  padding: 5px 9px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  text-align: start;
  cursor: pointer;
}
button:disabled { cursor: default; color: var(--text-3); }
button:focus-visible { outline-offset: -2px; }
button:hover:not(:disabled, [aria-pressed="true"]) { background: var(--surface-hover); }
button:is([data-action="apply"], [data-action="settings"], [data-action="retry"]):enabled { color: var(--primary-hover); }
.notice, button[data-action="confirm-clear"]:enabled { color: var(--danger); }
.habit-source { width: 100%; line-height: 1.6; color: var(--text-3); gap: 10px; }
.habit-source > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
small { flex: none; font-size: var(--font-sm); }
.quote { white-space: pre-wrap; font-size: var(--chat-font-size, 15px); color: var(--text-1); }
dialog {
  margin: auto;
  padding: 18px;
  width: min(388px, 100vw - 32px);
  color: var(--text-1);
  background: var(--material-strong);
}
dialog::backdrop { background: var(--scrim); }
dialog p { margin-block: 12px; color: var(--text-2); }
footer { justify-content: flex-end; }
@media (max-width: 900px), (max-height: 570px) {
  .habit-item { padding-block: 6px; }
}
</style>
