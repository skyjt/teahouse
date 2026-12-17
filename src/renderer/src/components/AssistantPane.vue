<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onUnmounted, ref, watch } from 'vue'
import type { AssistantAnswer, AssistantProgress, AssistantRequest, AssistantSource } from '../../../shared/assistant'
import type { MsgStatusEvent, SettingsView } from '../../../shared/ipc'
import { useAssistantStore } from '../stores/assistant'
import { useAssistantMemoriesStore } from '../stores/assistant-memories'
import { useAssistantTodosStore } from '../stores/assistant-todos'
import { useChatStore } from '../stores/chat'
import { useDirectoryStore } from '../stores/directory'
import { useGroupsStore } from '../stores/groups'
import { usePeersStore } from '../stores/peers'
import { assistantError, assistantRequestId } from '../utils/assistant'
import { briefGroups } from '../utils/assistant-brief'
import { progressLabel } from '../utils/assistant-recap'
import { workLabel } from '../utils/assistant-work'
import { chatEnterAction } from '../utils/chat-enter'
import { isPlainEscape } from '../utils/escape'
import { tr } from '../utils/i18n'
import { isImeCompositionKey } from '../utils/ime'
import { briefTime, separatorTime } from '../utils/time'
import AssistantBrief from './AssistantBrief.vue'
import AssistantMark from './AssistantMark.vue'
import AssistantMemoryPage from './AssistantMemoryPage.vue'
import AssistantTodoButton from './AssistantTodoButton.vue'
import AssistantTodos from './AssistantTodos.vue'
import AssistantWaiting from './AssistantWaiting.vue'
import AssistantWorkTimeline from './AssistantWorkTimeline.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ settings: SettingsView; convId?: string }>()
const emit = defineEmits<{ settings: [page: 'settings' | 'rename' | 'replyStyle']; located: [] }>()
const assistant = useAssistantStore()
const memories = useAssistantMemoriesStore()
const todos = useAssistantTodosStore()
type Collection = 'todos' | 'memories'
const collection = ref<Collection>()
const locateFailed = ref(false)
const pendingCount = computed(() => todos.items.filter(item => item.status === 'pending').length)
const chat = useChatStore()
const groups = useGroupsStore()
const peers = usePeersStore()
const directory = useDirectoryStore()
const api = window.pantry

type Turn = { question: string; answer: AssistantAnswer }
type Thread = { convId?: string; turns: Turn[] }
const thread = ref<Thread>({ turns: [] })
const recent = ref<Thread[]>([])
const draft = ref('')
const pending = ref<{ id: string; question: string; text: string; lookup?: Turn }>()
const asking = computed(() => pending.value?.lookup ? undefined : pending.value)
const notice = ref('')
const retryQuestion = ref('')
const canRetry = computed(() => !!notice.value && !!retryQuestion.value && draft.value.trim() === retryQuestion.value)
const detached = ref(false)
const checking = ref(false)
const editor = ref<HTMLTextAreaElement>()
const log = ref<HTMLElement>()
const help = ref<HTMLDialogElement>()
const range = ref<HTMLDialogElement>()
const choosingScope = ref(false)
const filter = ref('')
const examples = computed(() => [
  { icon: 'list', text: tr('今天有什么需要我跟进的？') },
  { icon: 'clock', text: tr('昨天有哪些事情还没处理？') },
  { icon: 'chat', text: tr('谁还在等我回复？') },
  { icon: 'search', text: tr('最近有哪些项目进展？') }
])
const title = computed(() => collection.value === 'todos' ? tr('我的待办')
  : collection.value === 'memories' ? tr('个人记忆')
  : thread.value.turns[0]?.question || pending.value?.question || tr('新对话'))
const started = computed(() => !!pending.value || !!thread.value.turns.length)
const excluded = computed(() => new Set(assistant.settings.excluded))
const scope = computed(() => thread.value.convId)
const available = computed(() => !scope.value || allowed(scope.value))
const waitingForRemoval = computed(() => !scope.value && !!chat.pendingRemoval)
const allChats = computed(() => excluded.value.size ? tr('未排除的聊天') : tr('全部聊天'))
const scopeLabel = computed(() => !scope.value ? allChats.value
  : available.value ? conversationName(scope.value) : tr('会话不可用'))
const choices = computed(() => {
  const query = filter.value.trim().toLowerCase()
  return chat.visibleConvs.filter(c => !excluded.value.has(c.id))
    .map(c => ({ id: c.id, name: conversationName(c.id), icon: c.type === 'group' ? 'users' : 'chat' }))
    .filter(c => c.name.toLowerCase().includes(query))
})
const canStart = computed(() => !collection.value && assistant.settings.enabled && available.value &&
  !waitingForRemoval.value && !checking.value && !pending.value)
const canAsk = computed(() => canStart.value && !!draft.value.trim() && draft.value.length <= 12000)
let composing = false
let navigation = 0

function conversationName(id: string): string {
  const conv = chat.conversationsById.get(id)
  if (!conv) return tr('会话不可用')
  if (conv.type === 'group') return groups.nameOf(conv.peerId)
  const peer = peers.byId(conv.peerId)
  const label = peer && directory.identities.get(peer)
  return [peers.nameOf(conv.peerId), label].filter(Boolean).join(' · ')
}

function allowed(id: string): boolean {
  return !excluded.value.has(id) && id !== chat.pendingRemoval?.convId && chat.conversationsById.has(id)
}

function focusEditor(): void {
  void nextTick(() => editor.value?.focus({ preventScroll: true }))
}

function scrollToEnd(): void {
  detached.value = false
  void nextTick(() => {
    if (log.value && !detached.value) log.value.scrollTop = log.value.scrollHeight
  })
}

function onRead(): void {
  const el = log.value
  if (!el) return
  if (el.scrollHeight - el.clientHeight - el.scrollTop <= 2) detached.value = false
  else if (asking.value) detached.value = true
}

let frame: number | undefined
let queued = ''
function clearStream(): void {
  if (frame !== undefined) cancelAnimationFrame(frame)
  frame = undefined
  queued = ''
}

function cancel(): void {
  const active = pending.value
  if (!active) return
  clearStream()
  detached.value = false
  pending.value = undefined
  if (!active.lookup) draft.value = active.question
  void api.cancelAssistant(active.id).catch(() => {})
}

function setCollection(next?: Collection): void {
  collection.value = next
  todos.setVisible(next === 'todos')
  locateFailed.value = false
}

function newThread(convId?: string, keepDraft = false): void {
  navigation++
  setCollection()
  checking.value = false
  cancel()
  thread.value = { convId, turns: [] }
  notice.value = ''
  detached.value = false
  retryQuestion.value = ''
  if (!keepDraft) draft.value = ''
  focusEditor()
}

function openCollection(next: Collection): void {
  navigation++
  checking.value = false
  cancel()
  setCollection(next)
  if (next === 'todos') void todos.load()
  else void memories.load()
}

async function returnToChat(): Promise<void> {
  if (thread.value.turns.length) return resume(thread.value)
  navigation++
  setCollection()
  focusEditor()
}

function chooseScope(id?: string): void {
  range.value?.close()
  if (scope.value !== id) newThread(id, true)
  else focusEditor()
}

function openRange(): void {
  filter.value = ''
  choosingScope.value = true
  void nextTick(() => range.value?.showModal())
}

function sources(item: Thread): AssistantSource[] {
  return item.turns.flatMap(turn => turn.answer.sources)
}

type AnswerPart = { text: string; number?: never; source?: never } | { text: string; number: number; source: AssistantSource }
function answerParts(answer: AssistantAnswer): AnswerPart[] {
  const text = answer.text
  if (answer.brief || answer.search === 'none' || answer.search === 'local' || answer.sourceFallback) return [{ text }]
  const parts: AnswerPart[] = []
  let start = 0
  for (const match of text.matchAll(/\[(\d+)\]/g)) {
    const number = Number(match[1])
    const source = answer.sources[number - 1]
    if (!source) continue
    if (match.index > start) parts.push({ text: text.slice(start, match.index) })
    parts.push({ text: match[0], number, source })
    start = match.index + match[0].length
  }
  if (start < text.length) parts.push({ text: text.slice(start) })
  return parts
}

function references(answer: AssistantAnswer) {
  if (answer.brief || answer.search === 'local' || answer.search === 'none') return []
  const cited = new Set(answer.sourceFallback ?? Array.from(answer.text.matchAll(/\[(\d+)\]/g), m => Number(m[1])))
  return Array.from(cited).flatMap(number => {
    const source = answer.sources[number - 1]
    if (!source) return []
    const saved = !!memories.find(source)
    const action = source.file || source.truncated ? undefined : { saved, label: saved ? tr('已记住') : tr('记住这条') }
    return [{ source, number, action }]
  })
}

async function remember(source: AssistantSource): Promise<void> {
  if (checking.value || collection.value || memories.busy || source.file || source.truncated ||
    !allowed(source.convId) || memories.find(source)) return
  const run = navigation
  notice.value = ''
  const ok = await memories.act('remember', source)
  if (!ok && run === navigation) notice.value = memories.error || tr('保存失败，请重试。')
}

function readableAnswer(answer: AssistantAnswer): string {
  if (answer.sourceFallback) {
    const excerpts = references(answer).map(({ source, number }) => '[' + number + '] ' + sourceTitle(source) + ' · ' + source.text)
    return [answer.text, ...excerpts].join('\n')
  }
  if (answer.brief) {
    const groups = briefGroups(answer.brief, briefTitle).map(group => {
      const lines = group.entries.flatMap(entry => entry.messages.map(line =>
        (line.kind ? '  ' : '• ') + [line.label, line.byline, line.text].filter(Boolean).join(' · ')))
      return [group.title, ...lines].join('\n')
    })
    return [answer.text, ...groups].join('\n\n')
  }
  if (answer.search !== 'local') return answer.text
  const lines = answer.points.map(point => {
    const label = point.progress && progressLabel(point.progress, point.source.sender)
    return [label, point.origin?.text.slice(0, 100), point.text].filter(Boolean).join(' · ')
  })
  const work = answer.work?.flatMap(thread => thread.events.map(({ source, kind }) =>
    [workLabel(kind), sourceTitle(source), source.text].join(' · '))) ?? []
  return [answer.text, ...lines, ...work].join('\n')
}

function briefTitle(source: AssistantSource): string {
  return sourceTitle(source, undefined, briefTime(source.ts))
}

function sourceTitle(source: AssistantSource, progress?: AssistantProgress, time = separatorTime(source.ts)): string {
  const chatName = conversationName(source.convId)
  const named = progress === 'taken' || progress === 'waiting'
  const single = source.convId.startsWith('single:')
  const samePeer = single && (source.sender === chatName || chatName.startsWith(source.sender + ' · '))
  const sender = named || progress === 'promised' || progress === 'acknowledged' || samePeer ? '' : source.sender
  const chatTitle = named && single && source.sender === chatName ? '' : chatName
  return [chatTitle, sender, time].filter(Boolean).join(' · ')
}

// 只保留可查证的整轮问答，追问也可能包含上一条的材料。
function discard(matches: (item: Thread) => boolean): void {
  const retained = recent.value.filter(item => !matches(item))
  if (retained.length !== recent.value.length) recent.value = retained
  if (!matches(thread.value)) return
  navigation++
  checking.value = false
  cancel()
  thread.value = { convId: scope.value, turns: [] }
  notice.value = tr('来源已失效，请重新提问。')
}

function includesInbox(item: Thread): boolean {
  return item.turns.some(turn => turn.answer.inbox)
}

function onMessageChange(event: MsgStatusEvent): void {
  if (event.status !== 'recalled') return
  if (!scope.value || scope.value === event.convId) cancel()
  discard(item => sources(item).some(s => s.msgId === event.id && s.convId === event.convId) ||
    ((!item.convId || item.convId === event.convId) && includesInbox(item)))
}
const stopUpdated = api.onMsgUpdated(onMessageChange)
const stopStatus = api.onMsgStatus(onMessageChange)
// 撤销倒计时内，聊天仍在数据库中。仅允许查找其他指定会话。
watch(() => chat.pendingRemoval?.convId, id => {
  if (id && (!scope.value || scope.value === id)) cancel()
}, { flush: 'sync' })
watch([excluded, () => chat.conversationsById, () => chat.pendingRemoval?.convId], () => {
  discard(item => !!(item.convId && !allowed(item.convId)) || sources(item).some(s => !allowed(s.convId)))
})
watch(() => assistant.settings, (next, previous) => {
  if (!next.enabled || next.revision !== previous.revision) cancel()
  const previousExcluded = new Set(previous.excluded)
  if (next.excluded.some(id => !previousExcluded.has(id))) discard(includesInbox)
  if (!next.enabled) setCollection()
  if (!next.enabled || next.chat?.baseUrl !== previous.chat?.baseUrl || next.chat?.protocol !== previous.chat?.protocol) {
    navigation++
    checking.value = false
    recent.value = []
    thread.value = { turns: [] }
    draft.value = notice.value = ''
  }
}, { flush: 'sync' })

// 历史只留在窗口内。重新打开时回查原消息，避免展示已撤回或清库前的内容。
async function resume(item: Thread): Promise<void> {
  if (!recent.value.includes(item)) return
  setCollection()
  cancel()
  const run = ++navigation
  checking.value = true
  notice.value = ''
  try {
    // 主进程逐条读取原消息。长对话分批核对，离开或来源失效后不再排队。
    const unique = [...new Map(sources(item).map(s => [s.msgId, s])).values()]
    const batchSize = 8
    for (let i = 0; i < unique.length; i += batchSize) {
      const valid = await Promise.all(unique.slice(i, i + batchSize).map(async s => {
        const msg = await api.getMessageById(s.msgId)
        return allowed(s.convId) && msg?.convId === s.convId && msg.seq === s.seq && msg.ts === s.ts && msg.status === 'sent'
      }))
      if (run !== navigation || !recent.value.includes(item)) return
      if (!valid.every(Boolean)) {
        discard(t => t === item)
        notice.value = tr('来源已失效，请重新提问。')
        return
      }
    }
    if (thread.value !== item) {
      thread.value = item
      draft.value = ''
      scrollToEnd()
    }
    focusEditor()
  } catch {
    if (run === navigation) {
      discard(t => t === item)
      notice.value = tr('聊天记录读取失败')
    }
  } finally {
    if (run === navigation) checking.value = false
  }
}

function recentHistory() {
  const history: AssistantRequest['history'] = []
  for (const turn of thread.value.turns.slice(-3)) {
    // 追问只沿用用户原问题。收信明细可能有兼容联系人的姓名，交给工具按当前范围重新核对。
    if (turn.answer.inbox) {
      history.push({ role: 'user', content: turn.question }, { role: 'assistant', content: '已在本机核对，追问请重新调用工具。' })
      continue
    }
    // 简报和进展可能包含多条完整原话，追问只保留问题和概览，重新按当前范围查证。
    const content = turn.answer.work || turn.answer.brief || turn.answer.sourceFallback
      ? turn.answer.text : readableAnswer(turn.answer)
    history.push({ role: 'user', content: turn.question }, { role: 'assistant', content })
  }
  return history
}

async function ask(lookup?: Turn): Promise<void> {
  let text: string
  if (lookup) {
    const day = lookup.answer.briefDay
    if (!canStart.value || !day || !thread.value.turns.includes(lookup)) return
    // 查找后续独立核对原简报的日期和范围，不发送草稿、先前问答或界面译文。
    text = day === 'today' ? '今天有什么需要我跟进的？' : '昨天有哪些事情还没处理？'
  } else {
    if (!canAsk.value) return
    text = draft.value.trim()
  }
  const id = assistantRequestId()
  navigation++
  pending.value = { id, question: text, text: '', lookup }
  notice.value = ''
  retryQuestion.value = ''
  if (!lookup) {
    draft.value = ''
    scrollToEnd()
    focusEditor()
  }
  try {
    const context = lookup ? { briefLookup: true } : {
      history: recentHistory(), queryToken: thread.value.turns.at(-1)?.answer.queryToken
    }
    const result = await api.runAssistant({ id, revision: assistant.settings.revision, task: 'ask', text, convId: scope.value, ...context })
    if (pending.value?.id !== id) return
    if (!result.ok) {
      notice.value = assistantError(result.error, result.status)
    } else if (result.value.sources.some(s => !allowed(s.convId) || (scope.value && scope.value !== s.convId))) {
      notice.value = tr('来源已失效，请重新提问。')
    } else if (lookup) {
      lookup.answer = result.value
      if (copied.value === lookup) copied.value = undefined
    } else {
      const current = thread.value
      current.turns.push({ question: text, answer: result.value })
      recent.value = [current, ...recent.value.filter(item => item !== current)].slice(0, 12)
      const streamed = !!pending.value.text || !!queued
      clearStream()
      pending.value = undefined
      if (streamed && !detached.value) scrollToEnd()
      return
    }
  } catch {
    if (pending.value?.id === id) notice.value = assistantError('network')
  } finally {
    if (pending.value?.id === id) {
      clearStream()
      pending.value = undefined
      if (!lookup) {
        detached.value = false
        draft.value = retryQuestion.value = text
      }
    }
  }
}

const stopDelta = api.onAssistantDelta(delta => {
  if (pending.value?.id !== delta.id || pending.value.lookup) return
  queued += delta.text
  if (frame !== undefined) return
  // 同一帧的增量合并渲染，先核对滚动位置，避免用户上翻时被拉回底部。
  frame = requestAnimationFrame(() => {
    frame = undefined
    if (pending.value?.id !== delta.id) return
    onRead()
    pending.value.text += queued
    queued = ''
    if (!detached.value) scrollToEnd()
  })
})

function onKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || isImeCompositionKey(event, composing)) return
  if (isPlainEscape(event) && pending.value) {
    event.preventDefault()
    cancel()
  } else if (event.key === 'Enter' && chatEnterAction(event, props.settings.sendKey) === 'send') {
    event.preventDefault()
    if (!event.repeat) void ask()
  }
}

watch([draft, started, collection], () => {
  const el = editor.value
  if (!el || collection.value) return
  el.style.height = 'auto'
  if (draft.value) el.style.height = el.scrollHeight + 'px'
}, { flush: 'post' })

async function locate(source: AssistantSource): Promise<void> {
  const run = ++navigation
  locateFailed.value = false
  const current = () => run === navigation && allowed(source.convId) && assistant.settings.enabled
  const found = await chat.jumpToMessage(source.convId, source.seq, source.msgId, current).catch(() => false)
  if (!current()) return
  if (found) emit('located')
  else if (collection.value) locateFailed.value = true
  else notice.value = tr('无法定位这条记录，请刷新结果后再试。')
}

const copied = ref<Turn>()
let copyTimer: ReturnType<typeof setTimeout> | undefined
async function copy(turn: Turn): Promise<void> {
  try {
    await navigator.clipboard.writeText(readableAnswer(turn.answer))
    copied.value = turn
    clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { copied.value = undefined }, 1800)
  } catch {
    notice.value = tr('复制失败，请重试。')
  }
}

onActivated(() => {
  if (props.convId) newThread(props.convId)
  else if (collection.value) openCollection(collection.value)
  else if (thread.value.turns.length) void resume(thread.value)
  else focusEditor()
})
onDeactivated(() => {
  // KeepAlive 会保留当前页签，后台无需持续盘点进展。
  todos.setVisible(false)
  navigation++
  checking.value = false
  composing = false
  help.value?.close()
  range.value?.close()
  cancel()
})
onUnmounted(() => {
  navigation++
  cancel()
  todos.setVisible(false)
  stopDelta()
  stopUpdated()
  stopStatus()
  clearTimeout(copyTimer)
})
</script>

<template>
  <section class="assistant" :aria-label="tr('个人助手')">
    <aside>
      <header data-window-drag>
        <h2 class="pane-title truncate" data-window-drag>{{ assistant.settings.name }}</h2>
        <button class="icon-control" type="button" :title="tr('修改助手名字')" :aria-label="tr('修改助手名字')"
          @click="emit('settings', 'rename')"><PantryIcon name="edit" size="inline" /></button>
      </header>
      <nav :aria-label="tr('个人助手')">
        <button class="row" type="button" :aria-current="!collection && !started || undefined"
          @click="collection && !started ? returnToChat() : newThread()">
          <PantryIcon name="edit" />{{ tr('新对话') }}
        </button>
        <button class="row todo-nav" type="button" :aria-current="collection === 'todos' || undefined" @click="openCollection('todos')">
          <PantryIcon name="list" /><span class="truncate">{{ tr('我的待办') }}</span>
          <small v-if="pendingCount" class="todo-count" :title="tr('待处理')">{{ pendingCount }}</small>
        </button>
        <button class="row memory-nav" type="button" :title="tr('个人记忆')" :aria-current="collection === 'memories' || undefined"
          @click="openCollection('memories')">
          <PantryIcon name="pin" /><span class="truncate">{{ tr('个人记忆') }}</span>
        </button>
        <h3 v-if="recent.length">{{ tr('最近提问') }}</h3>
        <button v-for="(item, i) in recent" :key="i" class="row" type="button" :title="item.turns[0].question"
          :aria-current="!collection && item === thread || undefined" @click="resume(item)">
          <span class="truncate">{{ item.turns[0].question }}</span>
        </button>
      </nav>
      <button type="button" class="row settings" :aria-label="tr('助手设置')" @click="emit('settings', 'settings')">
        <PantryIcon name="settings" />{{ tr('助手设置') }}
      </button>
    </aside>

    <main>
      <header data-window-drag>
        <h1 class="pane-title truncate" data-window-drag :title="title">{{ title }}</h1>
        <button v-if="collection" type="button" class="help back-to-chat" :aria-label="tr('返回对话')"
          :title="tr('返回对话')" @click="returnToChat">
          <PantryIcon name="chevron-left" size="inline" /><span>{{ tr('返回对话') }}</span>
        </button>
        <button v-else type="button" class="help" :aria-label="tr('使用帮助')" :title="tr('使用帮助')" @click="help?.showModal()">
          <PantryIcon name="info" size="inline" /><span>{{ tr('使用帮助') }}</span>
        </button>
      </header>
      <AssistantTodos v-if="collection === 'todos'" :source-title="sourceTitle" :locate-failed="locateFailed"
        @locate="locate" @retry="openCollection('todos')" />
      <AssistantMemoryPage v-else-if="collection === 'memories'" :source-title="sourceTitle" :conversation-name="conversationName"
        :locate-failed="locateFailed" @locate="locate" @retry="openCollection('memories')"
        @reset="locateFailed = false" @settings="emit('settings', 'replyStyle')" />
      <div v-show="!collection" class="body" :class="{ intro: !started }">
        <div v-if="started" ref="log" class="answers" tabindex="0" :aria-busy="checking" @keydown.esc="onKey" @scroll="onRead">
          <div class="column">
            <article v-for="(turn, index) in thread.turns" :key="index">
              <div class="question">{{ turn.question }}</div>
              <div class="byline">
                <AssistantMark :size="22" /><strong class="truncate">{{ assistant.settings.name }}</strong>
                <small v-if="turn.answer.search !== 'none'" class="truncate">
                  {{ scope ? scopeLabel : turn.answer.inbox ? tr('本机核对')
                    : excluded.size ? tr('未排除的茶话间聊天') : tr('全部茶话间聊天') }}
                </small>
              </div>
              <p class="answer" :aria-live="turn.answer.briefDay ? 'polite' : undefined">
                <template v-for="(piece, i) in answerParts(turn.answer)" :key="i">
                  <button v-if="piece.source" class="inline-citation" type="button" :disabled="checking"
                    :title="sourceTitle(piece.source) + '\n' + piece.source.text" :aria-label="tr('查看第 {0} 条来源', { 0: piece.number })"
                    @click="locate(piece.source)">{{ piece.text }}</button>
                  <template v-else>{{ piece.text }}</template>
                </template>
              </p>
              <AssistantBrief v-if="turn.answer.brief?.length" :items="turn.answer.brief"
                :source-title="briefTitle" :disabled="checking" @locate="locate" />
              <div v-for="work in turn.answer.work" :key="work.events[0].source.msgId" class="work-entry">
                <AssistantWorkTimeline :thread="work" :chat-name="conversationName(work.events[0].source.convId)"
                  :disabled="checking" @locate="locate" />
                <AssistantTodoButton :source="work.events[0].source" />
              </div>
              <div v-for="point in turn.answer.points" :key="point.source.msgId" class="progress-entry">
                <button type="button" class="source" :disabled="checking" :title="tr('查看原消息')" @click="locate(point.source)">
                  <span>
                    <small><strong v-if="point.progress">{{ progressLabel(point.progress, point.source.sender) }}</strong>
                      {{ sourceTitle(point.source, point.progress) }}</small>
                    {{ point.text }}
                  </span>
                  <PantryIcon name="chevron-right" size="inline" />
                </button>
                <button v-if="point.origin" type="button" class="previous" :disabled="checking"
                  :title="tr('查看前文') + ' · ' + sourceTitle(point.origin)" @click="locate(point.origin)">
                  <PantryIcon name="quote" :size="14" />
                  <span class="truncate">{{ point.origin.sender }} · {{ point.origin.text }}</span>
                </button>
                <AssistantTodoButton v-if="point.progress === 'waiting' || point.progress === 'promised'"
                  :source="point.origin ?? point.source" />
              </div>
              <div v-for="{ source, number, action } in references(turn.answer)" :key="source.msgId" class="citation">
                <button class="source" type="button" :disabled="checking" :title="source.text" @click="locate(source)">
                  <small>[{{ number }}]</small>
                  <span>
                    <small>{{ sourceTitle(source) }}</small>
                    <span class="citation-quote">{{ source.text }}</span>
                  </span>
                  <PantryIcon name="chevron-right" size="inline" />
                </button>
                <button v-if="action" type="button" class="memory-action" :data-remembered="action.saved"
                  :aria-disabled="checking || memories.busy || action.saved" :title="action.label"
                  :aria-label="action.label" :aria-description="source.text" @click="remember(source)">
                  <PantryIcon name="pin" size="inline" />
                  <span v-if="action.saved">{{ action.label }}</span>
                </button>
              </div>
              <div class="answer-actions">
                <button type="button" class="copy" @click="copy(turn)">
                  <PantryIcon :name="copied === turn ? 'check' : 'copy'" size="inline" />
                  {{ copied === turn ? tr('已复制') : tr('复制') }}
                </button>
                <button v-if="turn.answer.briefDay" type="button" class="brief-lookup"
                  :title="tr('将相关消息片段交给已配置的模型核对')" :data-lookup="turn.answer.briefLookup"
                  :aria-disabled="!canStart" :aria-busy="pending?.lookup === turn" @click="ask(turn)">
                  <template v-if="pending?.lookup === turn">
                    <PantryIcon name="loader" size="inline" class="spin" />
                    <span class="brief-lookup-status" role="status">{{ tr('正在查找后续…') }}</span>
                  </template>
                  <template v-else>
                    <PantryIcon name="search" size="inline" />
                    {{ turn.answer.briefLookup ? tr('再次查找后续') : tr('查找后续') }}
                  </template>
                </button>
                <button v-if="pending?.lookup === turn" type="button" class="brief-lookup-cancel" @click="cancel">
                  <PantryIcon name="x" size="inline" />{{ tr('取消') }}
                </button>
              </div>
            </article>
            <article v-if="asking">
              <div class="question">{{ asking.question }}</div>
              <div class="byline"><AssistantMark :size="22" /><strong>{{ assistant.settings.name }}</strong></div>
              <p v-if="asking.text" class="answer" role="status">{{ asking.text }}</p>
              <AssistantWaiting v-else :key="asking.id" task="ask" />
            </article>
          </div>
        </div>
        <div class="column composer">
          <button v-if="detached && started" type="button" class="latest" :title="tr('回到最新回答')"
            :aria-label="tr('回到最新回答')" @click="scrollToEnd">
            <PantryIcon name="chevron-down" size="inline" />
          </button>
          <div v-if="!started" class="welcome">
            <AssistantMark :size="46" />
            <h2>{{ tr('{0}，想先做点什么？', { 0: settings.nick }) }}</h2>
          </div>
          <div class="ask-box">
            <textarea ref="editor" v-model="draft" :readonly="!!asking || checking" :rows="started ? 1 : 2"
              :aria-label="tr('向助手提问')" :placeholder="started ? tr('继续问…') : tr('问个问题，或查找聊天记录…')"
              @compositionstart="composing = true" @compositionend="composing = false" @blur="composing = false"
              @input="retryQuestion = ''; notice = ''" @keydown="onKey"></textarea>
            <div class="actions">
              <button type="button" class="scope" :title="scopeLabel" :aria-label="tr('查找范围 · {0}', { 0: scopeLabel })"
                aria-haspopup="dialog" @click="openRange">
                <PantryIcon name="chat" size="inline" /><span class="truncate">{{ scopeLabel }}</span>
                <PantryIcon name="chevron-down" :size="14" />
              </button>
              <button v-if="asking" type="button" class="send" @click="cancel(); focusEditor()">
                <PantryIcon name="x" size="inline" />{{ tr('取消') }}
              </button>
              <button v-else type="button" class="send" :disabled="!canAsk" @click="ask()">
                <PantryIcon :name="canRetry ? 'refresh' : 'send'" size="inline" />{{ canRetry ? tr('重试') : tr('提问') }}
              </button>
            </div>
          </div>
          <p v-if="waitingForRemoval" class="notice" role="status">{{ tr('正在删除聊天，可先选择其他会话提问。') }}</p>
          <p v-else-if="draft.length > 12000" class="notice" role="status">{{ tr('问题最多可输入 12000 个字符。') }}</p>
          <p v-else-if="notice" class="notice" role="status">{{ notice }}</p>
          <div v-if="!started" class="examples">
            <h3>{{ tr('试试这样问') }}</h3>
            <button v-for="item in examples" :key="item.icon" type="button" class="row"
              @click="draft = item.text; focusEditor()">
              <PantryIcon :name="item.icon" /><span>{{ item.text }}</span><PantryIcon name="chevron-right" size="inline" />
            </button>
          </div>
        </div>
      </div>
    </main>

    <dialog v-if="choosingScope" ref="range" class="dialog-panel" aria-modal="true" aria-labelledby="scope-title"
      @close="choosingScope = false">
      <header>
        <h2 id="scope-title" class="pane-title">{{ tr('查找范围') }}</h2>
        <button class="icon-control" type="button" :aria-label="tr('关闭')" @click="range?.close()">
          <PantryIcon name="x" />
        </button>
      </header>
      <p>{{ tr('原话只查未排除的茶话间会话。选择全部聊天时，统计也包含内网通和飞鸽。') }}</p>
      <p v-if="started">{{ tr('切换范围会开启新对话，保留正在输入的问题。') }}</p>
      <button type="button" class="row" :aria-pressed="!scope" @click="chooseScope()">
        <PantryIcon name="chat" /><span>{{ allChats }}</span><PantryIcon v-if="!scope" name="check" />
      </button>
      <input v-model="filter" type="search" :placeholder="tr('只查一个会话')" :aria-label="tr('只查一个会话')" />
      <div class="choices">
        <button v-for="item in choices" :key="item.id" type="button" class="row" :aria-pressed="item.id === scope"
          @click="chooseScope(item.id)">
          <PantryIcon :name="item.icon" /><span>{{ item.name }}</span><PantryIcon v-if="item.id === scope" name="check" />
        </button>
        <p v-if="!choices.length">{{ tr('没有匹配的会话') }}</p>
      </div>
    </dialog>
    <dialog ref="help" class="dialog-panel" aria-modal="true" aria-labelledby="help-title">
      <header>
        <h2 id="help-title" class="pane-title">{{ tr('使用帮助') }}</h2>
        <button type="button" class="icon-control" :aria-label="tr('关闭')" @click="help?.close()">
          <PantryIcon name="x" />
        </button>
      </header>
      <p>{{ tr('可以直接请助手写一条通知，也可以提到人名、时间或关键词查找聊天。点回答下的来源可查看原消息。') }}</p>
      <p>{{ tr('问「今天有什么需要我跟进的？」可在本机查看工作简报。点「记为待办」可保存事项，展开「已有进展」可核对后续消息。') }}</p>
      <p>{{ tr('点「查找后续」会将相关消息片段交给已配置的模型核对。今天的简报最多回查 7 天，昨天的简报只查昨天开始的事项。「可能的后续」不会改变待办状态。') }}</p>
      <p>{{ tr('助手设置里的「跟进提醒」默认关闭。开启后，马仔只在当前聊天空闲时提醒你核对未回复的问题、承诺和审批结果。点原话可定位，点 × 可收起这条提醒。') }}</p>
      <p>{{ tr('盘点回复、承诺和转交时，只在本机核对当前范围内最近 96 条文字。试试「我答应过哪些事？」或「哪些事已转交或取消？」') }}</p>
      <p>{{ tr('问「星河项目现在怎么样了？」可在本机查找项目原话和后续引用。展开过程可逐条核对，聊天进展不会修改待办状态。') }}</p>
      <p>{{ tr('可按时间、渠道、联系人和类型统计私聊、群聊及未读消息。兼容会话只向模型返回统计结果，原文和名单留在本机。') }}</p>
      <p>{{ tr('追问沿用当前范围。最近提问只保留在当前窗口，退出应用后清空。') }}</p>
    </dialog>
  </section>
</template>

<style scoped>
.assistant {
  display: flex;
  flex: 1;
  min-width: 0;
  background: var(--bg-window);
  color: var(--text-1);
}
aside, main, .body, nav {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
}
aside {
  flex: 0 0 clamp(210px, 26.77vw, 280px);
  background: var(--bg-list);
  border-right: 1px solid var(--line);
  padding: 0 9px 10px;
}
nav, .answers, .intro, .choices { overflow-y: auto; overscroll-behavior: contain; }
header, button, .welcome, .byline, .actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
header {
  flex: none;
  height: var(--window-bar, 88px);
  padding: 24px 8px 0;
}
.inline-titlebar header { padding-top: 0; }
main > header {
  justify-content: space-between;
  padding-inline: 19px calc(var(--window-buttons, 0px) + 14px);
  border-bottom: 1px solid var(--line);
}
.windows header[data-window-drag] { -webkit-app-region: drag; }
header button { -webkit-app-region: no-drag; }
button {
  flex: none;
  border: none;
  border-radius: var(--radius-control);
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  text-align: left;
}
button:hover:not(:disabled, [aria-disabled="true"]) { background: var(--surface-hover); }
button:focus-visible { outline-offset: -2px; }
button:disabled, button[aria-disabled="true"] { cursor: default; }
button[aria-current="true"], button[aria-pressed="true"] {
  color: var(--primary-hover);
  background: var(--surface-selected);
  font-weight: 600;
}
.row { width: 100%; min-height: 42px; gap: 10px; padding-inline: 10px; }
.row span, .source span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.todo-count { font-variant-numeric: tabular-nums; }
.settings, .help, .answer-actions, small, h3 { color: var(--text-3); }
.help, .answer-actions button { padding: 6px; gap: 5px; }
.answer-actions, small, h3 { font-weight: 400; font-size: var(--font-sm); }
.answer-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.brief-lookup[aria-disabled="false"], .brief-lookup[aria-busy="true"] { color: var(--primary-hover); }
.brief-lookup[aria-busy="true"] { cursor: progress; }
h3 { margin: 16px 0 8px; padding: 15px 9px 0; border-top: 1px solid var(--line); }

.column { width: min(688px, 100% - 64px); margin-inline: auto; }
.composer { position: relative; flex: none; padding: 8px 0 18px; }
.latest {
  position: absolute;
  bottom: calc(100% + 6px);
  left: calc(50% - 16px);
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  color: var(--primary-hover);
  background: var(--bg-list);
  border: 1px solid var(--line);
  border-radius: 50%;
  box-shadow: 0 2px 8px rgb(0 0 0 / 10%);
}
.intro .composer {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: 100%;
  padding-block: 28px 8vh;
}
.welcome { margin-bottom: 21px; gap: 12px; }
.welcome h2 { font-size: 23px; line-height: 1.4; overflow-wrap: anywhere; }
.welcome svg, .byline svg, .examples svg { flex: none; color: var(--rail-focus); }
.ask-box {
  padding: 15px 14px 12px;
  border: 1px solid var(--control-edge);
  border-radius: 14px;
  background: var(--bg-input);
  box-shadow: var(--shadow-soft);
}
.ask-box:focus-within {
  border-color: var(--primary);
  box-shadow: 0 0 0 2px var(--primary-weak);
}
textarea {
  display: block;
  width: 100%;
  max-height: 22vh;
  padding-inline: 3px;
  border: none;
  background: transparent;
  color: inherit;
  font-size: var(--chat-font-size, 15px);
  line-height: 1.65;
  outline: none;
  resize: none;
}
textarea::placeholder, input::placeholder { color: var(--text-placeholder); }
.actions { justify-content: space-between; margin-top: 13px; }
.scope, .send { gap: 5px; height: 32px; }
.scope { min-width: 0; flex-shrink: 1; background: var(--primary-weak); color: var(--primary-hover); font-size: var(--font-sm); padding-inline: 7px; }
.send { padding-inline: 15px; background: var(--primary); color: var(--on-primary); }
.send:disabled { background: var(--surface-hover); color: var(--text-3); }
.send:hover:not(:disabled) { background: var(--primary-hover); }
.send:focus-visible { outline-color: var(--on-primary); outline-offset: -4px; }
.examples { margin-top: 25px; }
.examples h3 { margin: 4px 0 6px; border: 0; padding: 0 9px; }
.examples .row {
  min-height: 51px;
  padding: 8px 5px;
  font-size: 15px;
  border-radius: 0;
  border-bottom: 1px solid var(--line);
}
.examples svg:last-child { color: var(--text-3); }
.notice { color: var(--danger); font-size: var(--font-sm); margin-top: 8px; }
.answers { flex: 1; padding-block: 24px 8px; }
.answers[aria-busy="true"] { visibility: hidden; }
article { padding-bottom: 18px; font-size: var(--chat-font-size, 15px); }
.question, .answer { line-height: 1.8; overflow-wrap: anywhere; white-space: pre-wrap; user-select: text; }
.question {
  width: fit-content;
  max-width: 88%;
  margin-inline-start: auto;
  margin-bottom: 18px;
  padding: 7px 14px;
  border-radius: var(--radius-overlay);
  background: var(--primary-weak);
}
.byline { color: var(--primary-hover); margin-bottom: 8px; }
.answer { margin-bottom: 6px; }
.inline-citation {
  display: inline-block;
  white-space: nowrap;
  vertical-align: baseline;
  margin-inline: 2px;
  padding: 0 4px;
  font-size: var(--font-sm);
  line-height: 1.5;
  color: var(--primary-hover);
  background: var(--primary-weak);
  font-variant-numeric: tabular-nums;
}
.citation-quote { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.source {
  width: 100%;
  padding: 8px 10px;
  margin-block: 6px;
  background: var(--bg-list);
  font-size: var(--font-md);
}
.source small { display: block; white-space: normal; overflow-wrap: anywhere; }
.progress-entry, .citation, .work-entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 4px;
}
.progress-entry { margin-block: 10px; }
.work-entry { margin-block: 12px; }
.work-entry + .work-entry { border-top: 1px solid var(--line); padding-top: 10px; }
.work-entry .todo-action { align-self: start; }
.progress-entry .source { margin: 0; line-height: 1.6; }
.source:only-child, .source:has(+ .previous) { grid-column: 1 / -1; }
.progress-entry strong { font-weight: 500; color: var(--primary-hover); margin-inline-end: 8px; }
.memory-action {
  justify-content: center;
  min-width: 36px;
  min-height: 32px;
  gap: 4px;
  padding-inline: 6px;
  font-size: var(--font-sm);
  color: var(--rail-focus);
}
.memory-action[data-remembered="true"] svg { fill: currentColor; }
.previous { justify-self: start; max-width: 100%; padding: 4px 10px; color: var(--text-2); font-size: var(--font-sm); }
.previous svg { flex: none; }
dialog {
  margin: auto;
  padding: 16px 20px;
  width: min(430px, 100vw - 32px);
  max-height: calc(100vh - 32px);
  color: var(--text-1);
  background: var(--material-strong);
}
dialog[open] { display: flex; flex-direction: column; gap: 10px; }
dialog::backdrop { background: var(--scrim); }
dialog header { justify-content: space-between; padding: 0; height: auto; }
dialog p { color: var(--text-2); line-height: 1.65; }
.choices { max-height: 42vh; }
.choices button { padding-block: 6px; }
input {
  flex: none;
  padding: 8px;
  font-size: inherit;
  color: inherit;
  border: 1px solid var(--control-edge);
  border-radius: var(--radius-control);
  background: var(--bg-input);
}
input:focus-visible { outline: 1px solid var(--primary); }
@media (max-width: 900px), (max-height: 570px) {
  .column { width: min(688px, 100% - 36px); }
  .intro .composer { padding-block: 12px; }
  .welcome { margin-bottom: 12px; }
  .welcome h2 { font-size: 20px; }
  .ask-box { padding: 10px; }
  .actions, .examples { margin-top: 8px; }
  .examples .row { min-height: 42px; }
}
@media (max-width: 760px) {
  aside { flex-basis: 176px; }
  .help span, .memory-action span { display: none; }
  main > header { padding-inline: 12px calc(var(--window-buttons, 0px) + 6px); }
}
@media (max-width: 650px) {
  .assistant { flex-direction: column; }
  main { display: contents; }
  main > header { order: -1; }
  aside, nav { flex-direction: row; align-items: center; }
  aside { flex-basis: 46px; padding: 0 6px; border: 0; }
  aside header { max-width: 36%; padding: 0 4px; height: auto; gap: 2px; }
  nav { overflow: auto; }
  nav h3 { display: none; }
  nav .row { min-height: 32px; width: auto; max-width: 140px; padding-inline: 6px; gap: 4px; }
  .settings { width: 36px; font-size: 0; gap: 0; }
  .welcome h2 { font-size: 18px; }
}
</style>
