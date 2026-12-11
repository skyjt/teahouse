<script setup lang="ts">
import { messageText } from '../utils/message-text'
import { tr } from '../utils/i18n'
import { computed, ref, watch } from 'vue'
import type { MessageView, ReplyMeta } from '../../../shared/ipc'
import type { PkGame } from '../../../shared/pk'
import { splitEmojiText } from '../utils/compat-emoji'
import { messageStatusHint, shouldShowSeparator, textParts } from '../utils/message-row'
import { readReceiptView } from '../utils/read-receipt'
import { separatorTime } from '../utils/time'
import AvatarMark from './AvatarMark.vue'
import CompatEmoji from './CompatEmoji.vue'
import FileCard from './FileCard.vue'
import ImageBubble from './ImageBubble.vue'
import PantryIcon from './PantryIcon.vue'
import PkBubble from './PkBubble.vue'
import ScreenHistoryCard from './ScreenHistoryCard.vue'
import { useChatStore } from '../stores/chat'
import { usePeersStore } from '../stores/peers'

const props = defineProps<{
  msg: MessageView
  nextMsg?: MessageView
  prevTs: number | null
  isGroupConv: boolean
  senderName: string
  senderAvatar: number
  senderAvatarHash: string
  highlighted: boolean
  canSendPk: boolean
  pkDisabledReason: string
  recallVisible: boolean
  recallDisabledReason: string
  /** 已读回执分母（决议 #322）：可接收回执的其他成员数，0 表示对端版本不支持，退回原「已送达」显示 */
  readAudience: number
}>()

const emit = defineEmits<{
  chat: [nodeId: string]
  contextmenu: [event: MouseEvent, msg: MessageView]
  forward: [msg: MessageView]
  recall: [msg: MessageView]
  'participate-pk': [game: PkGame]
  resend: [msgId: string]
  'reply-to': [convId: string, msgId: string]
  'read-board': [msg: MessageView, event: MouseEvent]
}>()

const showSeparator = computed(() => shouldShowSeparator(props.msg.ts, props.prevTs))
const showGroupSender = computed(
  () =>
    props.isGroupConv &&
    !props.msg.isMine &&
    props.msg.kind !== 'system' &&
    props.msg.status !== 'recalled'
)
const compactReceipt = computed(() => {
  const next = props.nextMsg
  return props.msg.kind === 'text' && props.msg.isMine && props.msg.status === 'sent' &&
    next?.kind === 'text' && next.isMine && next.status === 'sent' && !shouldShowSeparator(next.ts, props.msg.ts)
})
const receiptExpanded = ref(false)
const receiptLabel = computed(() => props.isGroupConv ? tr('已发送') : tr('已送达'))
const parts = computed(() => textParts(props.msg.text, props.isGroupConv ? props.msg.mentionLinks : undefined))
const statusHint = computed(() => messageStatusHint(props.msg.kind, props.msg.status))
/**
 * 已读标记（决议 #322）：只挂在"我发出的、已送达的"文本/图片/文件上。
 * `readAudience` 为 0 表示对端未声明 rr1（或群里没有其他可接收成员），一律退回原「已送达」显示。
 */
const readReceipt = computed(() => {
  const msg = props.msg
  if (!msg.isMine || msg.status !== 'sent') return null
  if (!['text', 'image', 'file'].includes(msg.kind)) return null
  if (props.readAudience <= 0) return null
  return readReceiptView(msg.readBy, props.readAudience, props.isGroupConv)
})
/** 已读标记接管后不再重复显示「已发送」角标（决议 #322） */
const showCompactReceipt = computed(() => compactReceipt.value && !readReceipt.value)

function openMessageMenu(event: MouseEvent): void {
  emit('contextmenu', event, props.msg)
}

function openTextLink(url: string): void {
  void window.pantry.openUrl(url)
}

/** 文件柜上传提示：点一下直接打开本机落盘目录（决议 #274） */
function revealSystemTarget(): void {
  const transferId = props.msg.fileRef?.transferId
  if (transferId) void window.pantry.revealTransfer(transferId)
}

const peersStore = usePeersStore()
const chatStore = useChatStore()
const historicalReply = ref<MessageView | null>()

watch(
  [() => props.msg.replyTo, () => props.msg.convId],
  async ([replyTo, convId], _previous, onCleanup) => {
    historicalReply.value = undefined
    if (!replyTo) return
    let canceled = false
    onCleanup(() => {
      canceled = true
    })
    const message = await chatStore.getConversationMessage(convId, replyTo)
    if (!canceled) historicalReply.value = message
  },
  { immediate: true }
)

const replySource = computed(() => props.msg.replyTo
  ? chatStore.getCachedMessage(props.msg.convId, props.msg.replyTo) ?? historicalReply.value
  : null)

const replyMeta = computed((): ReplyMeta => {
  const replyTo = props.msg.replyTo
  if (!replyTo) return { id: '', senderName: '', text: '' }
  const replyMsg = replySource.value
  if (!replyMsg) {
    return {
      id: replyTo,
      senderName: '',
      text: historicalReply.value === undefined ? tr('正在加载原消息…') : tr('原消息不可用')
    }
  }
  let senderName = ''
  let text = replyMsg.text
  if (replyMsg.status === 'recalled') {
    text = tr('消息已被撤回')
  } else if (replyMsg.isMine) {
    senderName = tr('我')
  } else {
    senderName = peersStore.nameOf(replyMsg.senderId) || tr('未知成员')
  }
  return { id: replyTo, senderName, text }
})
</script>

<template>
  <div v-if="showSeparator" class="sep">{{ separatorTime(props.msg.ts) }}</div>
  <!-- 文件柜上传提示（决议 #274）带 fileRef，可点开落盘目录；其余系统提示是纯文本 -->
  <button
    v-if="props.msg.kind === 'system' && !props.msg.screenRef && props.msg.fileRef"
    class="system-line system-action"
    @click="revealSystemTarget"
  >
    {{ messageText(props.msg) }}
  </button>
  <div v-else-if="props.msg.kind === 'system' && !props.msg.screenRef" class="system-line">{{ messageText(props.msg) }}</div>
  <div
    v-else-if="props.msg.status !== 'recalled'"
    :id="`msg-${props.msg.id}`"
    class="row"
    :class="[props.msg.isMine ? 'mine' : 'peer', { highlight: props.highlighted }]"
  >
    <AvatarMark
      v-if="showGroupSender"
      class="msg-avatar"
      :avatar="props.senderAvatar"
      :avatar-hash="props.senderAvatarHash"
      :name="props.senderName"
    />
    <span class="message-stack" :class="{ 'file-stack': props.msg.kind === 'file' }">
      <button v-if="showGroupSender" type="button" class="sender"
        :title="tr('与{0}私聊', { 0: props.senderName })" @click="emit('chat', props.msg.senderId)">{{ props.senderName }}</button>
      <ScreenHistoryCard v-if="props.msg.screenRef" :record="props.msg.screenRef" />
      <FileCard
        v-else-if="props.msg.kind === 'file'"
        :msg="props.msg"
        class="message-surface"
        @contextmenu.prevent.stop="openMessageMenu"
      />
      <ImageBubble
        v-else-if="props.msg.kind === 'image' || props.msg.kind === 'sticker'"
        :msg="props.msg"
        class="message-surface"
        :recall-visible="props.recallVisible"
        :recall-disabled-reason="props.recallDisabledReason"
        @forward="emit('forward', props.msg)"
        @recall="emit('recall', props.msg)"
      />
      <PkBubble
        v-else-if="props.msg.kind === 'pk'"
        :msg="props.msg"
        :mine="props.msg.isMine"
        :show-action="!props.msg.isMine"
        :action-disabled="!props.canSendPk"
        :disabled-reason="props.pkDisabledReason"
        class="message-surface"
        @participate="emit('participate-pk', $event)"
        @contextmenu.prevent.stop="openMessageMenu"
      />
      <div
        v-else
        class="bubble message-surface"
        @contextmenu.prevent.stop="openMessageMenu"
      >
        <template v-for="(part, partIndex) in parts" :key="partIndex">
          <button
            v-if="part.url"
            class="text-link"
            type="button"
            @click.stop="openTextLink(part.url)"
          >
            {{ part.text }}
          </button>
          <button v-else-if="part.memberId && part.memberId !== chatStore.selfId" type="button" class="text-link"
            :title="tr('与{0}私聊', { 0: peersStore.nameOf(part.memberId) })"
            @click.stop="emit('chat', part.memberId)">{{ part.text }}</button>
          <span v-else>
            <template
              v-for="(emojiPart, emojiPartIndex) in splitEmojiText(part.text)"
              :key="emojiPartIndex"
            >
              <CompatEmoji v-if="emojiPart.emoji" :emoji="emojiPart.text" />
              <span v-else>{{ emojiPart.text }}</span>
            </template>
          </span>
        </template>
        <button v-if="showCompactReceipt" type="button" class="receipt-check" :title="receiptLabel"
          :aria-label="receiptLabel" :aria-expanded="receiptExpanded" @click.stop="receiptExpanded = !receiptExpanded">
          <PantryIcon name="check" :size="12" /><span v-if="receiptExpanded">{{ receiptLabel }}</span>
        </button>
      </div>
      <button v-if="props.msg.replyTo" type="button" class="reply-quote"
        :disabled="!replySource || replySource.status === 'recalled'"
        @click.stop="$emit('reply-to', props.msg.convId, props.msg.replyTo)">
        <span class="reply-quote-label">{{ tr('引用') }}</span>
        <span class="reply-quote-sender" v-if="replyMeta.senderName" :title="replyMeta.senderName">{{ tr('{0}：', { 0: replyMeta.senderName }) }}</span>
        <span class="reply-quote-text">{{ replyMeta.text }}</span>
      </button>
      <span v-if="!compactReceipt && !readReceipt && props.msg.isMine && props.msg.status === 'sent' &&
        !['system', 'file', 'image', 'sticker'].includes(props.msg.kind)" class="delivery-state">{{ receiptLabel }}</span>
    </span>
    <!-- 已读标记（决议 #322）：挂在我发出的文本/图片/文件气泡前，部分已读可点开已读看板 -->
    <button v-if="readReceipt && readReceipt.clickable" type="button" class="read-state partial"
      :class="readReceipt.tone" :title="readReceipt.title" :aria-label="readReceipt.title"
      :aria-haspopup="true" @click.stop="emit('read-board', props.msg, $event)">
      <span class="read-label">{{ readReceipt.label }}</span>
    </button>
    <span v-else-if="readReceipt" class="read-state" :class="readReceipt.tone" :title="readReceipt.title">
      <PantryIcon v-if="readReceipt.tone === 'all' && !readReceipt.label" name="checkCircle" :size="14" />
      <span v-else class="read-label">{{ readReceipt.label }}</span>
    </span>
    <!-- 附件的 offer ACK 仅表示已通知；完成结果由 FileCard / ImageBubble 展示。 -->
    <span v-if="props.msg.isMine && props.msg.kind !== 'system' && props.msg.status !== 'sent'" class="status">
      <PantryIcon v-if="props.msg.status === 'sending'" class="spin" name="loader" :size="13" />
      <PantryIcon
        v-else-if="props.msg.status === 'canceled'"
        class="canceled"
        name="x"
        :size="13"
        :title="tr('发送取消')"
      />
      <button type="button"
        v-else-if="props.msg.status === 'queued'"
        class="queued"
        :title="tr('对方上线后自动送达')"
        @click="emit('resend', props.msg.id)"
      >
        <PantryIcon name="clock" :size="13" />
      </button>
      <button type="button"
        v-else
        class="fail"
        :aria-label="tr('发送失败，点击重发')"
        :title="tr('发送失败，点击重发')"
        @click="emit('resend', props.msg.id)"
      >
        !
      </button>
    </span>
  </div>
  <div v-if="props.msg.isMine && statusHint" class="hint" :class="props.msg.status">
    {{ statusHint }}
  </div>
</template>

<style scoped src="../styles/message-surface.css"></style>
<style scoped>
.system-action {
  display: block;
  width: 100%;
  border: none;
  background: transparent;
  cursor: pointer;
}
.system-action:hover {
  color: var(--primary);
  text-decoration: underline;
}
.row.highlight .message-surface {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: no-preference) {
  .row.highlight .message-surface { animation: message-locate 2.4s ease-out forwards; }
  @keyframes message-locate {
    0%, 55% { outline-color: var(--primary); }
    100% { outline-color: transparent; }
  }
}
.message-surface {
  flex-shrink: 0;
}
.reply-quote {
  border: 0;
  font: inherit;
  text-align: start;
  max-width: 100%;
  padding: 5px 9px;
  border-radius: 3px 6px 6px 3px;
  border-left: 2px solid var(--primary);
  background: var(--surface-hover);
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-2);
  overflow: hidden;
  user-select: none;
  display: flex;  /* 使用 flex 布局 */
  align-items: baseline;  /* 基线对齐 */
  gap: 4px;  /* 元素间距 */
}
.reply-quote:enabled:hover {
  cursor: pointer;
  background: rgba(var(--primary-rgb), 0.12);
  border-left-color: rgba(var(--primary-rgb), 0.7);
}
.row.mine .reply-quote {
  border-left-color: rgba(var(--primary-rgb), 0.5);
}
.row.mine .reply-quote:enabled:hover {
  border-left-color: rgba(var(--primary-rgb), 0.8);
}
.reply-quote-label {
  display: none;
}
.reply-quote-sender {
  font-weight: 600;
  color: var(--primary);
  max-width: 40%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.reply-quote-text {
  flex: 1;  /* 占据剩余空间 */
  min-width: 0;  /* 关键：允许收缩 */
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-2);
}
.status {
  font-size: 12px;
  color: var(--text-3);
  flex-shrink: 0;
  margin-bottom: 4px;
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
}
.receipt-check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 24px;
  min-height: 24px;
  margin-inline-start: 2px;
  vertical-align: middle;
  border: 0;
  border-radius: var(--radius-control);
  color: var(--text-2);
  background: transparent;
  font-size: var(--font-xs);
  cursor: pointer;
  user-select: none;
}
.delivery-state {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-3);
}
.status .canceled {
  color: var(--text-3);
}
.status button { min-width: 24px; height: 24px; border: 0; border-radius: var(--radius-control); background: transparent; color: inherit; }
.status:has(button) { width: 24px; height: 24px; }
.status .fail {
  color: var(--danger);
  cursor: pointer;
  font-weight: 700;
  padding: 0 4px;
}
.status .queued {
  cursor: pointer;
  display: grid;
  place-items: center;
}
/* 已读标记（决议 #322）：单聊文字版与群聊三态共用一个槽位，宽度稳定不推挤气泡。
   决议 #323：部分已读是普通数字，靠 min-width == height 的胶囊底表示"圈起来的计数"，不再用 ①②③ 取号字符。 */
.read-state {
  flex: 0 0 auto;
  align-self: center;
  display: grid;
  place-items: center;
  min-width: 22px;
  height: 22px;
  padding: 0 4px;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  font-family: inherit;
  font-size: var(--font-xs);
  line-height: 1;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.read-state.partial {
  cursor: pointer;
  color: var(--primary);
  background: var(--primary-weak);
}
.read-state.partial:hover,
.read-state.partial:focus-visible {
  background: var(--surface-selected);
}
.read-state.all {
  color: var(--online);
}
.spin {
  display: inline-block;
  animation: rotate 1s linear infinite;
}
@keyframes rotate {
  to {
    transform: rotate(360deg);
  }
}
.hint {
  font-size: 11px;
  color: var(--text-3);
  text-align: right;
  margin: 0 28px 4px 0;
}
.hint.failed {
  color: var(--danger);
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
