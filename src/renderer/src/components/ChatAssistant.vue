<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { AssistantAnswer, AssistantPoint, AssistantRequest, AssistantSource } from '../../../shared/assistant'
import type { MessageView } from '../../../shared/ipc'
import { useAssistantStore } from '../stores/assistant'
import { useChatStore } from '../stores/chat'
import { usePeersStore } from '../stores/peers'
import { assistantError, assistantRequestId } from '../utils/assistant'
import { progressLabel } from '../utils/assistant-recap'
import { canInsertReply, mergeRewrite, offersReply, rewriteRange, type AssistantDraft, type DraftEdit } from '../utils/chat-assistant'
import { isWindowAttended } from '../utils/window-attention'
import { useAssistantHints } from '../utils/use-assistant-hints'
import { useAssistantFollowUp } from '../utils/use-assistant-follow-up'
import { readingPosition } from '../utils/chat-viewport'
import { tr } from '../utils/i18n'
import { briefTime, separatorTime } from '../utils/time'
import AssistantMark from './AssistantMark.vue'
import AssistantTodoButton from './AssistantTodoButton.vue'
import AssistantWaiting from './AssistantWaiting.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{
  convId: string
  draft: string
  version: number
  quote: string | null
  canSend: boolean
  hidden: boolean
  atTail: boolean
  pauseFollowUp?: boolean
  readDraft: () => AssistantDraft | null
  writeDraft: (expected: AssistantDraft, edit: DraftEdit, undo: boolean) => number | null
  area: HTMLElement | null
  content: HTMLElement | null
}>()
const emit = defineEmits<{ ask: [] }>()
const assistant = useAssistantStore()
const chat = useChatStore()
const peers = usePeersStore()
const root = ref<HTMLElement>()
type Task = Exclude<AssistantRequest['task'], 'ask'>
const task = ref<Task>()
const result = shallowRef<AssistantAnswer>()
const target = shallowRef<AssistantSource>()
const snapshot = shallowRef<AssistantDraft>()
const revised = shallowRef<DraftEdit>()
const previous = shallowRef<{ recap: AssistantAnswer; top: number; index: number }>()
const undo = shallowRef<{ before: AssistantDraft; after: AssistantDraft }>()
const error = ref('')
const retryable = ref(false)
const pending = ref('')
const details = ref(false)
const changed = ref(false)
const selected = ref(0)
const away = ref(false)
const openedAtTail = ref(false)
const selectingMessages = ref(false)
const expanded = computed(() => !!task.value || !!undo.value)
const unchanged = computed(() => !!revised.value && revised.value.text === snapshot.value?.text)
const unread = computed(() => assistant.unread[props.convId])
const recapLabel = computed(() => unread.value ? tr('回顾未读') : tr('最近消息'))
const title = computed(() => {
  if (task.value === 'rewrite') return tr('整理一下')
  if (task.value === 'reply') return tr('回复{0}', { 0: target.value?.sender || tr('未知成员') })
  if (!result.value) return recapLabel.value
  if (result.value.unreadCount) return tr('{0} 条未读', { 0: result.value.unreadCount })
  const times = result.value.sources.map(s => s.ts)
  if (!times.length) return tr('最近消息')
  return tr('最近消息 · {0} 至 {1}', { 0: separatorTime(Math.min(...times)), 1: separatorTime(Math.max(...times)) })
})
const latest = computed(() => chat.activeMessages.at(-1))
const question = computed(() => {
  const row = latest.value
  if (!row || !props.canSend || props.draft || (props.quote && props.quote !== row.id) ||
      (chat.activeConv?.lastSeq !== undefined && row.seq < chat.activeConv.lastSeq)) return
  const quoted = row.replyTo ? chat.getCachedMessage(props.convId, row.replyTo) : undefined
  if (offersReply(row, chat.activeConv?.type === 'group', chat.selfId, quoted)) return row
})

// 一批回顾可能包含多个人的问题。逐条绑定主进程核实的原话，不能借用会话末行。
function currentSource(source: AssistantSource, mine?: boolean): boolean {
  if (changed.value || props.convId !== source.convId) return false
  const row = chat.getCachedMessage(source.convId, source.msgId)
  return !row || ((mine === undefined || row.isMine === mine) && row.kind === 'text' && row.status === 'sent' &&
    row.seq === source.seq && row.ts === source.ts && row.text === source.text)
}

function canReplyTo({ source, progress }: AssistantPoint): boolean {
  return progress === 'waiting' && props.canSend && !props.draft && (!props.quote || props.quote === source.msgId) &&
    currentSource(source, false)
}

function canRecordTodo(point: AssistantPoint): boolean {
  return (point.progress === 'waiting' || point.progress === 'promised') &&
    currentSource(point.source, point.progress === 'promised') && (!point.origin || currentSource(point.origin))
}

// Electron 22 不支持 text-wrap: pretty。结尾的两个汉字连同标点一起换行，原文不插入字符。
function findingParts(text: string): string[] {
  return text.split(/(\p{Script=Han}{2}[。？！….!?”」]{0,3})$/u, 2)
}

function replyFromRecap(point: AssistantPoint): void {
  if (task.value !== 'recap' || !visible.value || !result.value?.points.includes(point) || !canReplyTo(point)) return
  void run('reply', point.source)
}

function originTitle(origin: AssistantSource): string {
  const chars = Array.from(origin.text)
  const excerpt = chars.length > 100 ? chars.slice(0, 100).join('') + '…' : origin.text
  return tr('查看最初消息') + ' · ' + origin.sender + ' · ' + separatorTime(origin.ts) + '\n' + excerpt
}

const batch = computed(() => assistant.unreadRevision[props.convId])
const attended = ref(isWindowAttended())
function attention(): void { attended.value = isWindowAttended() }
window.addEventListener('focus', attention)
window.addEventListener('blur', attention)
document.addEventListener('visibilitychange', attention)
onBeforeUnmount(() => {
  window.removeEventListener('focus', attention)
  window.removeEventListener('blur', attention)
  document.removeEventListener('visibilitychange', attention)
})
const hintsEnabled = computed(() => assistant.settings.hints && !expanded.value && !props.hidden && props.atTail &&
  attended.value && !selectingMessages.value && chat.activeConvId === props.convId)
const { showRecap, showReply, showRewrite, dismiss, dismissedQuestion } = useAssistantHints(chat.selfId + '/' + props.convId, {
  get enabled() { return hintsEnabled.value },
  get draft() { return props.draft },
  get canSend() { return props.canSend },
  get question() { return question.value },
  get batch() { return latest.value?.isMine ? undefined : batch.value },
  get unread() { return unread.value }
})
const { item: follow, opened: followOpen, dismiss: dismissFollow, quiet: quietFollow } = useAssistantFollowUp(() => {
  const settings = assistant.settings
  if (!settings.enabled || !settings.followUps || !hintsEnabled.value || props.pauseFollowUp ||
      props.draft || props.quote || away.value || showRecap.value || showReply.value || showRewrite.value ||
      !chat.selfId || chat.activeConv?.muted || chat.pendingRemoval?.convId === props.convId ||
      settings.excluded.includes(props.convId) || !latest.value) return
  return { self: chat.selfId, convId: props.convId, revision: settings.revision,
    latest: latest.value.id, dismissedQuestion: dismissedQuestion.value }
})
const followLabel = computed(() => {
  switch (follow.value?.kind) {
    case 'reply': return tr('等我答复')
    case 'promise': return tr('我已答应')
    case 'approved': return tr('审批已通过')
    case 'returned': return tr('审批已退回')
  }
  return ''
})
function replyToFollow(): void {
  const item = follow.value
  if (!item || item.kind !== 'reply' || !currentSource(item.source, false) || !props.canSend || !props.readDraft()) return
  quietFollow()
  void run('reply', item.source)
}
watch(() => props.area, (area, _, cleanup) => {
  if (!area) return
  function selection(): void {
    const selected = document.getSelection()
    selectingMessages.value = !!selected && !selected.isCollapsed && !!area?.contains(selected.anchorNode)
  }
  selection()
  document.addEventListener('selectionchange', selection)
  cleanup(() => document.removeEventListener('selectionchange', selection))
}, { immediate: true })
const visible = computed(() => attended.value && !props.hidden && !away.value && (expanded.value
  ? !openedAtTail.value || props.atTail
  : showRecap.value || showReply.value || showRewrite.value || !!follow.value))

// 正在看会话末尾时，新来的一句话很快会被正常置读。保留手动回顾，
// 避免把这种实时对话也当成刚切回会话时积攒的未读反复提示。
let liveMessage: string | undefined
const stopArrival = window.pantry.onMsgNew(msg => {
  if (msg.convId === props.convId && !msg.isMine) {
    liveMessage = props.atTail && isWindowAttended() ? msg.id : undefined
  }
})
onBeforeUnmount(stopArrival)
watch(batch, () => {
  if (liveMessage && liveMessage === latest.value?.id && (unread.value ?? 0) <= 1) dismiss('recap')
  liveMessage = undefined
})

let generation = 0
function cancel(): void {
  generation++
  if (pending.value) void window.pantry.cancelAssistant(pending.value).catch(() => {})
  pending.value = ''
}

function close(): void {
  cancel()
  task.value = undefined
  result.value = undefined
  target.value = undefined
  snapshot.value = undefined
  revised.value = undefined
  previous.value = undefined
  undo.value = undefined
  changed.value = details.value = away.value = retryable.value = false
  error.value = ''
}

function escape(): boolean {
  if (!visible.value) return false
  // 搜索框等其他区域的 Esc 仍由该区域处理。
  const active = document.activeElement
  if (active !== document.body && !root.value?.closest('.chat')?.contains(active)) return false
  if (!expanded.value) {
    if (followOpen.value) { followOpen.value = false; return true }
    if (follow.value) dismissFollow()
    if (showRecap.value) dismiss('recap')
    if (showReply.value) dismiss('reply')
    if (showRewrite.value) dismiss('rewrite')
  } else if (details.value) details.value = false
  else close()
  return true
}

function fail(message: string, retry = false): void {
  cancel()
  error.value = message
  retryable.value = retry
  result.value = undefined
  revised.value = undefined
  details.value = false
}

function validDraft(): boolean {
  const current = props.readDraft()
  const original = snapshot.value
  return !!current && !!original && current.version === original.version && current.text === original.text &&
    current.start === original.start && current.end === original.end
}

async function run(kind: Task, source?: AssistantSource): Promise<void> {
  if (chat.activeConvId !== props.convId || !assistant.settings.enabled || assistant.settings.excluded.includes(props.convId)) return
  const draft = props.readDraft()
  if (kind !== 'recap' && !draft) return
  if (kind === 'reply' && (!source || source.convId !== props.convId || !props.canSend ||
      draft?.text || (props.quote && props.quote !== source.msgId))) return
  const back = kind === 'reply' && task.value === 'recap' && result.value
    ? { recap: result.value, top: root.value?.scrollTop ?? 0, index: result.value.points.findIndex(p => p.source === source) }
    : previous.value
  close()
  previous.value = back
  openedAtTail.value = props.atTail
  task.value = kind
  snapshot.value = draft ?? undefined
  target.value = source
  if (kind !== 'reply' || source?.msgId === question.value?.id) dismiss(kind)
  const edit = kind === 'rewrite' && draft ? rewriteRange(draft) : undefined
  if (kind === 'rewrite' && !edit) return fail(tr('请重新选择文字，保留完整的提及、链接和表情。'))
  const id = assistantRequestId()
  const origin = document.activeElement
  const rev = assistant.settings.revision
  const token = generation
  pending.value = id
  try {
    const response = await window.pantry.runAssistant({
      id, revision: rev, task: kind, convId: props.convId, messageId: source?.msgId, text: edit?.text
    })
    if (generation !== token || chat.activeConvId !== props.convId || assistant.settings.revision !== rev) return
    pending.value = ''
    if (kind !== 'recap' && !validDraft()) return fail(tr('草稿已更新，请重新操作。'))
    if (!response.ok) {
      if (response.error === 'format' && kind === 'rewrite') return fail(tr('未能核对整理结果，已保留原稿。'), true)
      if (response.error === 'format' && kind === 'reply') return fail(tr('没有合适的候选回复。'), true)
      return fail(assistantError(response.error, response.status), true)
    }
    const answer = response.value
    if (kind === 'rewrite' && draft && edit) {
      const proposal = mergeRewrite(draft, edit, answer.text)
      if (!proposal) return fail(tr('整理稿改变了提及、链接或换行，已保留原稿。'), true)
      revised.value = proposal
    }
    if (kind === 'reply') {
      if (!draft || !answer.suggestions.length || answer.suggestions.some(s => !canInsertReply(s, draft.mentions))) {
        return fail(assistantError('format'), true)
      }
      selected.value = 0
    }
    if (kind === 'recap' && !answer.points.length) return fail(assistantError('empty'), true)
    result.value = answer
    await nextTick()
    if (generation !== token || !root.value || !visible.value || !isWindowAttended()) return
    root.value.scrollTop = 0
    // 模型返回时，用户可能已用 Tab 或快捷键转去搜索。此时不抢走焦点。
    const active = document.activeElement
    if (active !== origin && active !== document.body && !root.value.contains(active)) return
    const focus = root.value.querySelector<HTMLButtonElement>('.chosen .sentence, .finding, .replace, .unchanged .tool')
    focus?.focus({ preventScroll: true })
  } catch {
    if (generation === token) fail(assistantError('network'), true)
  }
}

function reply(message: MessageView): void {
  if (message.convId !== props.convId || message.isMine || message.status === 'recalled' || message.kind !== 'text') return
  void run('reply', {
    msgId: message.id, convId: props.convId, text: message.text, sender: peers.nameOf(message.senderId),
    seq: message.seq, ts: message.ts
  })
}
function recap(): void { void run('recap') }
function rewrite(): void { void run('rewrite') }
function back(): void {
  const saved = previous.value
  if (!saved) return
  close()
  task.value = 'recap'
  result.value = saved.recap
  void nextTick(() => {
    if (!root.value || !visible.value || result.value !== saved.recap) return
    root.value.scrollTop = saved.top
    root.value.querySelectorAll('.point')[saved.index]?.querySelector<HTMLButtonElement>('.reply-action')?.focus({ preventScroll: true })
  })
}
defineExpose({ recap, reply, rewrite, escape })

function apply(): void {
  const before = snapshot.value
  const text = result.value?.suggestions[selected.value]
  const edit = task.value === 'rewrite' ? revised.value : text ? { text, start: text.length, end: text.length } : undefined
  if (!edit || !before || pending.value || props.hidden) return
  const version = props.writeDraft(before, edit, false)
  if (version === null) return fail(tr('草稿已更新，请重新操作。'))
  dismiss('rewrite')
  close()
  undo.value = { before, after: { ...before, ...edit, version } }
}
function revert(): void {
  const saved = undo.value
  if (!saved) return
  props.writeDraft(saved.after, saved.before, true)
  close()
}

function choose(event: KeyboardEvent): void {
  if (event.isComposing || task.value !== 'reply' || !result.value || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
  event.preventDefault()
  const n = result.value.suggestions.length
  selected.value = (selected.value + (event.key === 'ArrowDown' ? 1 : -1) + n) % n
  root.value?.querySelectorAll<HTMLButtonElement>('.sentence')[selected.value]?.focus()
}

function outside(event: PointerEvent): void {
  if (away.value || !(event.target instanceof Node) || root.value?.contains(event.target)) return
  if (task.value) close()
  else followOpen.value = false
}

watch(followOpen, (open, _, cleanup) => {
  if (!open) return
  document.addEventListener('pointerdown', outside, true)
  cleanup(() => document.removeEventListener('pointerdown', outside, true))
})

function usesSource(answer: AssistantAnswer | undefined, id: string): boolean {
  return !!answer && (answer.sources.some(s => s.msgId === id) ||
    answer.points.some(p => p.source.msgId === id || p.origin?.msgId === id))
}
watch(task, (active, _, cleanup) => {
  if (!active) return
  document.addEventListener('pointerdown', outside, true)
  const newMessage = window.pantry.onMsgNew(msg => {
    if (msg.convId !== props.convId || task.value === 'rewrite') return
    if (task.value === 'recap') changed.value = true
    else close()
  })
  const unavailable = (msg: Pick<MessageView, 'convId' | 'id' | 'status'>) => {
    if (msg.convId !== props.convId || msg.status !== 'recalled') return
    if (target.value?.msgId === msg.id || usesSource(result.value, msg.id) ||
        usesSource(previous.value?.recap, msg.id) || (task.value === 'recap' && pending.value)) {
      previous.value = undefined
      fail(tr('原消息不可用'))
    }
  }
  const updates = window.pantry.onMsgUpdated(unavailable)
  const statuses = window.pantry.onMsgStatus(unavailable)
  cleanup(() => {
    document.removeEventListener('pointerdown', outside, true)
    newMessage()
    updates()
    statuses()
  })
})
watch(() => props.version, version => {
  if (undo.value && undo.value.after.version !== version) undo.value = undefined
  if (task.value && task.value !== 'recap' && snapshot.value?.version !== version) close()
})
watch(() => props.canSend, allowed => {
  if (!allowed && task.value === 'reply') close()
})
watch([() => chat.activeConvId, () => chat.selfId, () => assistant.settings.revision], close, { flush: 'sync' })
onBeforeUnmount(close)

// 复用聊天自己的引用返回路径，保留来源窗口、阅读偏移和悬浮组内滚动位置。
let savedTop = 0
async function locate(source: AssistantSource): Promise<void> {
  const { area, content, convId } = props
  if (!area || !content || source.convId !== convId || away.value) return
  const token = ++generation
  const current = () => generation === token && chat.activeConvId === convId
  const msg = await window.pantry.getMessageById(source.msgId).catch(() => null)
  if (!current()) return
  if (!msg || msg.id !== source.msgId || msg.convId !== convId || msg.status === 'recalled' || msg.ts !== source.ts || msg.seq !== source.seq ||
      !msg.text.startsWith(source.text)) return fail(tr('原消息不可用'))
  let row = readingPosition(area, content)?.row
  while (row && !row.id.startsWith('msg-')) row = row.nextElementSibling ?? undefined
  const anchor = row && chat.getCachedMessage(convId, row.id.slice(4))
  if (!anchor || !row) return fail(tr('原消息不可用'))
  savedTop = root.value?.scrollTop ?? 0
  away.value = true
  const found = await chat.jumpToMessageById(convId, source.msgId, {
    id: anchor.id, seq: anchor.seq, offset: row.getBoundingClientRect().top - area.getBoundingClientRect().top
  }, current).catch(() => false)
  if (!current()) return
  if (found) area.focus({ preventScroll: true })
  else {
    away.value = false
    fail(tr('原消息不可用'))
  }
}
watch(() => chat.openScrollRun, () => {
  if (!away.value) { if (task.value) close(); return }
  if (chat.scrollTarget?.origin) return
  if (chat.scrollTarget?.offset === undefined) return close()
  away.value = false
  void nextTick(() => { if (root.value) root.value.scrollTop = savedTop })
})

// 输入框、引用条和「回到最新」都会改变可用高度。悬浮层绝不参与消息排版。
watch([root, () => props.area, visible, latest, () => props.atTail], ([host, area, shown, last, tail], _, cleanup) => {
  const bar = host?.parentElement
  const body = area?.parentElement
  if (!host || !bar || !body || !shown) return
  const row = tail && last && document.getElementById('msg-' + last.id)
  const bubble = row && row.querySelector('.bubble')
  const observer = new ResizeObserver(() => {
    const box = body.getBoundingClientRect()
    // 按未上移时的布局计算交叠。已经让位后的坐标和入场动画都不能参与下一次判断。
    const message = bubble && (!last.isMine || follow.value) && bubble.getBoundingClientRect()
    const hostLeft = host.getBoundingClientRect().left
    const top = box.bottom + 2 - host.scrollHeight
    const rowBottom = row && row.getBoundingClientRect().bottom
    const avoid = message && rowBottom && message.top - box.top > 124 &&
      [...host.querySelectorAll<HTMLElement>('.pill')].some(pill =>
        top + pill.offsetTop < rowBottom + 6 && hostLeft + pill.offsetLeft < message.right + 6 &&
        hostLeft + pill.offsetLeft + pill.offsetWidth > message.left - 6)
    const bottom = avoid ? Math.min(box.bottom, message.top) : box.bottom
    host.style.setProperty('--lift', bar.getBoundingClientRect().top - bottom + 'px')
    host.style.setProperty('--available', bottom - box.top + 'px')
  })
  observer.observe(bar)
  observer.observe(body)
  observer.observe(host)
  if (row) observer.observe(row)
  if (bubble) observer.observe(bubble)
  cleanup(() => observer.disconnect())
}, { flush: 'post' })
</script>

<template>
  <div v-show="visible" ref="root" class="chat-assistant" role="group" :aria-label="assistant.settings.name" @keydown="choose">
    <div v-if="undo" class="pill ribbon" role="status">
      <AssistantMark :size="18" />
      <span>{{ tr('草稿未发送') }}</span>
      <button type="button" class="action" @click="revert">{{ tr('撤销') }}</button>
      <button type="button" class="tool" :aria-label="tr('关闭')" @click="close"><PantryIcon name="x" size="inline" /></button>
    </div>
    <template v-else-if="task">
      <div v-if="unchanged" class="pill ribbon unchanged">
        <AssistantMark :size="18" />
        <span role="status">{{ tr('与原稿一致') }}</span>
        <button type="button" class="tool" :aria-label="tr('关闭')" @click="close"><PantryIcon name="x" size="inline" /></button>
      </div>
      <div v-else class="pill ribbon" :key="task">
        <button v-if="previous" type="button" class="tool" :title="tr('返回回顾')" :aria-label="tr('返回回顾')" @click="back">
          <PantryIcon name="chevron-left" size="inline" />
        </button>
        <AssistantMark :size="18" />
        <AssistantWaiting v-if="pending" :key="pending" :task="task" :title="title" />
        <span v-else :title="title">{{ title }}</span>
        <button v-if="task === 'recap' && result" type="button" class="action follow-up" :aria-label="tr('继续追问')"
          :title="tr('继续追问')" @click="emit('ask')"><span>{{ tr('继续追问') }}</span><PantryIcon name="chat" size="inline" /></button>
        <button v-else-if="result" type="button" class="tool" :aria-pressed="details"
          :aria-label="task === 'reply' ? tr('查看原话') : tr('对照原稿')" :title="task === 'reply' ? tr('查看原话') : tr('对照原稿')"
          @click="details = !details">
          <PantryIcon :name="task === 'reply' ? 'info' : 'quote'" size="inline" />
        </button>
        <button v-if="pending" type="button" class="action" @click="close">{{ tr('取消') }}</button>
        <button v-else type="button" class="tool" :aria-label="tr('关闭')" @click="close">
          <PantryIcon name="x" size="inline" />
        </button>
      </div>
      <div v-if="error" class="pill note" role="alert">
        <span>{{ error }}</span>
        <button v-if="retryable" type="button" class="action" @click="run(task, target)">{{ tr('重试') }}</button>
      </div>
      <template v-else-if="result && !unchanged">
        <template v-if="task === 'reply'">
          <button v-if="details && target" type="button" class="pill evidence" :title="tr('定位原消息')" @click="locate(target)">
            <small>{{ target.sender }} · {{ separatorTime(target.ts) }}</small>
            {{ target.text }}
          </button>
          <div v-for="(text, i) in result.suggestions" :key="i" class="pill candidate" :class="{ chosen: selected === i }">
            <button type="button" class="sentence" :aria-pressed="selected === i" @click="selected = i">{{ text }}</button>
            <button v-if="selected === i" type="button" class="action insert" @click="apply">{{ tr('输入') }}</button>
          </div>
        </template>
        <template v-else-if="task === 'rewrite' && revised">
          <div v-if="details" class="pill evidence"><small>{{ tr('原稿') }}</small>{{ snapshot?.text }}</div>
          <div class="pill proposal">{{ revised.text }}</div>
          <button type="button" class="pill replace primary" @click="apply">
            <PantryIcon name="edit" size="inline" />{{ tr('替换草稿') }}
          </button>
        </template>
        <template v-else-if="task === 'recap'">
          <div v-if="changed" class="pill note" role="status">{{ tr('有新消息，以下为此前的回顾。') }}</div>
          <div v-for="(point, index) in result.points" :key="index" class="pill point" :class="point.progress">
            <button type="button" class="finding"
              :title="point.source.sender + ' · ' + separatorTime(point.source.ts) + ' · ' + tr('定位原消息')"
              @click="locate(point.source)">
              <span>
                <small v-if="point.progress">{{ progressLabel(point.progress, point.source.sender) }}&ensp;</small><span
                  v-for="(part, i) in findingParts(point.text)" :key="i" :class="{ ending: i }">{{ part }}</span>
              </span>
              <PantryIcon v-if="!point.progress" name="external" :size="14" />
            </button>
            <button v-if="point.origin" type="button" class="action origin" :aria-label="tr('查看最初消息')"
              :aria-description="point.origin.text" :title="originTitle(point.origin)" @click="locate(point.origin)">
              <PantryIcon name="quote" size="inline" />
            </button>
            <button v-if="canReplyTo(point)" type="button" class="action reply-action" :aria-label="tr('帮我回复')"
              :aria-description="point.text" :title="tr('回复{0}', { 0: point.source.sender })" @click="replyFromRecap(point)">
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5-6 6 6 6M3 11h12q5 0 5 5v2" /></svg>
              <span>{{ tr('帮我回复') }}</span>
            </button>
            <AssistantTodoButton v-if="canRecordTodo(point)" :source="point.origin ?? point.source" />
          </div>
        </template>
      </template>
    </template>
    <template v-else>
      <template v-if="follow">
        <div class="pill hint follow-reminder" :data-kind="follow.kind">
          <button type="button" class="trigger" :aria-expanded="followOpen" @click="followOpen = !followOpen">
            <AssistantMark :size="17" />{{ followLabel }}
            <PantryIcon :name="followOpen ? 'chevron-up' : 'chevron-down'" :size="14" />
          </button>
          <button type="button" class="tool" :title="tr('不再提醒这件事')" :aria-label="tr('不再提醒这件事')" @click="dismissFollow">
            <PantryIcon name="x" :size="14" />
          </button>
        </div>
        <template v-if="followOpen">
          <button v-if="follow.origin" type="button" class="pill evidence follow-origin" :title="tr('查看最初消息')"
            @click="locate(follow.origin)">
            <small>{{ follow.origin.sender }} · {{ briefTime(follow.origin.ts) }}</small>
            <span>{{ follow.origin.text }}</span>
          </button>
          <div class="pill point follow-source">
            <button type="button" class="finding" :title="tr('定位原消息')" @click="locate(follow.source)">
              <span>
                <small>{{ follow.source.sender }} · {{ briefTime(follow.source.ts) }}</small>
                <span>{{ follow.source.text }}</span>
              </span>
              <PantryIcon name="external" :size="14" />
            </button>
            <button v-if="follow.kind === 'reply' && canSend" type="button" class="action reply-action"
              :aria-label="tr('帮我回复')" :title="tr('回复{0}', { 0: follow.source.sender })" @click="replyToFollow">
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5-6 6 6 6M3 11h12q5 0 5 5v2" /></svg>
              <span>{{ tr('帮我回复') }}</span>
            </button>
            <AssistantTodoButton v-if="follow.kind === 'promise' || follow.kind === 'reply'"
              :source="follow.origin ?? follow.source" @recorded="quietFollow" />
          </div>
        </template>
      </template>
      <div v-if="showRecap" class="pill hint">
        <button type="button" class="trigger" @click="recap"><PantryIcon name="list" size="inline" />{{ recapLabel }}</button>
        <button type="button" class="tool" :aria-label="tr('收起{0}', { 0: recapLabel })" @click="dismiss('recap')">
          <PantryIcon name="x" :size="14" />
        </button>
      </div>
      <div v-if="showReply && question" class="pill hint">
        <button type="button" class="trigger" @click="reply(question)">
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5-6 6 6 6M3 11h12q5 0 5 5v2" /></svg>
          {{ tr('帮我回复') }}
        </button>
        <button type="button" class="tool" :aria-label="tr('收起{0}', { 0: tr('帮我回复') })" @click="dismiss('reply')">
          <PantryIcon name="x" :size="14" />
        </button>
      </div>
      <div v-if="showRewrite" class="pill hint">
        <button type="button" class="trigger" @click="rewrite"><PantryIcon name="edit" size="inline" />{{ tr('整理一下') }}</button>
        <button type="button" class="tool" :aria-label="tr('收起{0}', { 0: tr('整理一下') })" @click="dismiss('rewrite')">
          <PantryIcon name="x" :size="14" />
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.input-bar .chat-assistant {
  --accent: var(--rail-focus);
  --edge: var(--primary-border);
  position: absolute;
  right: calc(var(--composer-row) - 2px);
  left: -8px;
  bottom: calc(100% + var(--lift, 0px) - 2px);
  max-height: max(64px, var(--available, 60vh));
  overflow: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  padding: 12px;
  pointer-events: none;
  font-size: var(--chat-font-size, 15px);
  line-height: 1.47;
  container-type: inline-size;
}
.chat-assistant::-webkit-scrollbar { width: 0; height: 0; }
button, .pill {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;
  color: inherit;
  text-align: left;
  font: inherit;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
button { border: 0; background: none; cursor: pointer; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: -3px; border-radius: 19px; }
svg { flex: none; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
.pill {
  flex: none;
  width: fit-content;
  max-width: min(100%, 48ch);
  overflow: hidden;
  border-radius: 19px;
  border: 1px solid var(--edge);
  background: var(--material-strong);
  color: var(--text-1);
  box-shadow: 0 3px 9px rgba(var(--primary-rgb), .12), var(--shadow-soft);
  pointer-events: auto;
}
.hint, .ribbon, .primary, .note { color: var(--accent); font-size: max(14px, .93em); line-height: 1.4; }
.hint, .ribbon { gap: 3px; padding: 2px 4px 2px 5px; }
.hint { background: linear-gradient(175deg, var(--material-strong) 38%, var(--primary-weak)); }
.hint:hover, .hint:focus-within, .candidate:hover, .point:hover, .point:focus-within, button.pill:hover { border-color: var(--accent); }
.trigger { min-height: 28px; padding: 3px 9px; font-weight: 500; }
.tool { width: 25px; height: 25px; flex: none; justify-content: center; border-radius: 50%; color: var(--text-3); }
.tool:hover, .tool[aria-pressed="true"] { color: var(--accent); background: var(--surface-selected); }
.ribbon { padding-left: 11px; font-size: max(13px, .87em); gap: 5px; }
.ribbon span, .note span, .finding span { min-width: 0; }
.ribbon > span { color: var(--primary-hover); }
.action {
  padding: 1px 7px 1px 10px;
  flex: none;
  color: var(--accent);
  box-shadow: inset 1px 0 var(--edge);
}
.action:hover { text-decoration: underline; text-underline-offset: 3px; }
.follow-up .pantry-icon { display: none; }
.note, .primary, .finding { padding: 6px 13px; }
.point { gap: 0; align-items: stretch; }
.point.waiting { max-width: min(100%, 60ch); }
.point.promised { max-width: min(100%, 52ch); }
.point .todo-action { border-radius: 0; box-shadow: inset 1px 0 var(--edge); }
.point .action { padding: 6px 12px; font-size: max(14px, .93em); }
.point button:where(:not([aria-disabled="true"])):hover { background: var(--surface-hover); text-decoration: none; }
.point:has(.finding:focus-visible) { outline: 2px solid var(--accent); outline-offset: -2px; }
.point .finding:focus-visible { outline: none; }
.point .action:focus-visible { outline: none; background: var(--primary); color: var(--on-primary); }
.finding { padding-block: 7px; text-wrap: pretty; }
.finding .ending { white-space: nowrap; }
.finding small { color: var(--text-2); font-size: max(13px, .87em); }
.follow-reminder .trigger { padding-inline-end: 2px; }
.follow-source small { display: block; margin-bottom: 2px; }
.follow-source .finding { min-width: 0; }
.follow-source .finding svg { flex: none; }
.follow-source .finding > span > span, .follow-origin > span {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
}
.waiting small, .promised small { color: var(--primary-hover); font-weight: 500; }
.reply-action { background: var(--primary-weak); color: var(--primary-hover); gap: 5px; }
.point .reply-action:hover { background: var(--primary); color: var(--on-primary); }
.finding .pantry-icon { color: var(--accent); }
.candidate { gap: 0; }
.sentence, .evidence, .proposal { display: block; padding: 7px 15px; }
.evidence, .proposal { user-select: text; }
.evidence { font-size: max(14px, .93em); background: var(--bg-list); }
.evidence small { display: block; color: var(--text-2); margin-bottom: 3px; font-size: var(--font-sm); }
.chosen, .primary { border-color: var(--primary); background: var(--primary-weak); color: var(--primary-hover); }
.candidate:has(.sentence:focus-visible) { border-color: var(--accent); }
.candidate:not(.chosen):has(.sentence:focus-visible) { background: var(--surface-hover); }
.candidate button:focus-visible { outline: none; border-radius: 0; }
.insert { align-self: stretch; padding: 5px 14px; font-size: max(14px, .93em); font-weight: 600; }
.insert:is(:hover, :focus-visible) { background: var(--primary); color: var(--on-primary); text-decoration: none; }
@container (max-width: 540px) {
  .follow-up .pantry-icon { display: block; }
  .follow-up span { display: none; }
  .action { padding-inline: 9px; }
  .sentence, .evidence, .proposal, .finding { padding: 6px 11px; }
  .point .action { padding-inline: 10px; }
  .reply-action span { display: none; }
}
@container (max-width: 320px) {
  .finding { padding-inline: 9px; gap: 4px; }
}
@media (max-height: 570px), (max-width: 820px) {
  .input-bar .chat-assistant { gap: 6px; }
}
@media (prefers-reduced-motion: no-preference) {
  .pill { animation: open 296ms cubic-bezier(.18,.73,.22,1) backwards; }
  .pill:nth-last-child(2) { animation-delay: 44ms; }
  .pill:nth-last-child(3), .hint:nth-last-child(2) { animation-delay: 90ms; }
  .pill:nth-last-child(4) { animation-delay: 132ms; }
  .pill:nth-last-child(n+5) { animation-delay: 176ms; }
  .candidate { transition: border-color 175ms, background-color 175ms; }
  .insert { animation: open 175ms ease-out; }
  @keyframes open {
    from { opacity: 0; transform: translateY(4px); clip-path: inset(0 0 0 calc(100% - 32px) round 19px); }
    to { opacity: 1; transform: translateY(0); clip-path: inset(-10px -10px -10px -10px round 19px); }
  }
}
@media (forced-colors: active) {
  .pill { border-color: ButtonText; }
  .chosen { outline: 2px solid Highlight; }
  .candidate button:focus-visible { outline: 2px solid Highlight; }
}
</style>
