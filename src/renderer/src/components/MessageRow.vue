<script setup lang="ts">
import { messageText } from '../utils/message-text'
import { tr } from '../utils/i18n'
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue'
import type { MessageView, ReplyMeta } from '../../../shared/ipc'
import type { PkGame } from '../../../shared/pk'
import { splitEmojiText } from '../utils/compat-emoji'
import { messagePreviewEnd } from '../utils/long-message'
import { chatVisibleHeight } from '../utils/chat-viewport'
import { continuesText, messageStatusHint, shouldShowSeparator, textParts } from '../utils/message-row'
import { separatorTime } from '../utils/time'
import AvatarMark from './AvatarMark.vue'
import CompatEmoji from './CompatEmoji.vue'
import FileCard from './FileCard.vue'
import ImageBubble from './ImageBubble.vue'
import MessageReceipt from './MessageReceipt.vue'
import PantryIcon from './PantryIcon.vue'
import PkBubble from './PkBubble.vue'
import ScreenHistoryCard from './ScreenHistoryCard.vue'
import { useChatStore } from '../stores/chat'
import { usePeersStore } from '../stores/peers'

const MarkdownBubble = defineAsyncComponent(() => import('./MarkdownBubble.vue'))

const props = defineProps<{
  msg: MessageView
  nextMsg?: MessageView
  prevTs: number | null
  isGroupConv: boolean
  highlighted: boolean
  canSendPk: boolean
  pkDisabledReason: string
  recallVisible: boolean
  recallDisabledReason: string
}>()

const emit = defineEmits<{
  chat: [nodeId: string]
  contextmenu: [event: MouseEvent, msg: MessageView]
  forward: [msg: MessageView]
  recall: [msg: MessageView]
  'participate-pk': [game: PkGame]
  resend: [msgId: string]
  'reply-to': [message: MessageView]
}>()

const showSeparator = computed(() => shouldShowSeparator(props.msg.ts, props.prevTs))
const showGroupSender = computed(
  () =>
    props.isGroupConv &&
    !props.msg.isMine &&
    props.msg.kind !== 'system' &&
    props.msg.status !== 'recalled'
)
const continues = computed(() => continuesText(props.msg, props.nextMsg))
const showReceipt = computed(() => props.msg.isMine && props.msg.status === 'sent' &&
  (props.msg.kind === 'text' || props.msg.kind === 'pk'))
const receiptLabel = computed(() => props.isGroupConv ? tr('已发送') : tr('已送达'))
const expanded = ref(false)
const mentions = computed(() => props.isGroupConv ? props.msg.mentionLinks : undefined)
const previewEnd = computed(() => props.msg.kind === 'text'
  ? messagePreviewEnd(props.msg.text, mentions.value, props.msg.format === 'markdown') : props.msg.text.length)
const foldable = computed(() => previewEnd.value < props.msg.text.length)
const visibleText = computed(() => expanded.value ? props.msg.text : props.msg.text.slice(0, previewEnd.value))
const parts = computed(() => {
  const text = visibleText.value
  const clipped = text.length < props.msg.text.length
  const links = clipped ? mentions.value?.filter(item => item.end <= text.length) : mentions.value
  const segments = textParts(text, links)
  if (clipped && segments.length === 1 && segments[0].url) segments[0].url = ''
  return segments
})
const statusHint = computed(() => messageStatusHint(props.msg.kind, props.msg.status, props.isGroupConv))

function openMessageMenu(event: MouseEvent): void {
  emit('contextmenu', event, props.msg)
}

function openTextLink(url: string): void {
  void window.pantry.openUrl(url)
}

async function toggleFullText(event: MouseEvent): Promise<void> {
  const bubble = (event.currentTarget as HTMLElement).closest('.bubble')
  const area = bubble?.closest<HTMLElement>('.msgs')
  expanded.value = !expanded.value
  if (!bubble || !area) return
  await nextTick()
  // 等聊天视口处理完跟随底部和内容高度变化，再将超出视口的开头带回读者眼前。
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!bubble.isConnected) return
    const top = bubble.getBoundingClientRect().top - area.getBoundingClientRect().top
    if (top < 0 || top >= chatVisibleHeight(area)) area.scrollTop += top - 12
  }))
}

/** 文件柜上传提示：点一下直接打开本机落盘目录（决议 #274） */
function revealSystemTarget(): void {
  const transferId = props.msg.fileRef?.transferId
  if (transferId) void window.pantry.revealTransfer(transferId)
}

const peersStore = usePeersStore()
// 只有显示群发送者的行才订阅通讯录，单聊恢复在线状态时无需重新遍历整页消息。
const sender = computed(() => peersStore.byId(props.msg.senderId))
const senderName = computed(() => peersStore.nameOf(props.msg.senderId))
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
    :class="[props.msg.isMine ? 'mine' : 'peer', { highlight: props.highlighted, continues, 'quoted-receipt': showReceipt && props.msg.replyTo }]"
  >
    <AvatarMark
      v-if="showGroupSender"
      class="msg-avatar"
      :avatar="sender?.avatar ?? -1"
      :avatar-hash="sender?.avatarHash ?? ''"
      :name="senderName"
    />
    <span class="message-stack" :class="{ 'file-stack': props.msg.kind === 'file' }">
      <button v-if="showGroupSender" type="button" class="sender"
        :title="tr('与{0}私聊', { 0: senderName })" @click="emit('chat', props.msg.senderId)">{{ senderName }}</button>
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
        <MarkdownBubble v-if="props.msg.kind === 'text' && props.msg.format === 'markdown'"
          :text="visibleText" :truncated="!expanded && foldable" />
        <template v-else v-for="(part, partIndex) in parts" :key="partIndex">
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
              v-for="(emojiPart, emojiPartIndex) in splitEmojiText(part.text, 512)"
              :key="emojiPartIndex"
            >
              <CompatEmoji v-if="emojiPart.emoji" :emoji="emojiPart.text" />
              <span v-else>{{ emojiPart.text }}</span>
            </template>
          </span>
        </template>
        <button v-if="foldable" type="button" class="fold-toggle" :aria-expanded="expanded" @click.stop="toggleFullText">
          {{ expanded ? tr('收起') : tr('展开全文') }}
          <PantryIcon :name="expanded ? 'chevron-up' : 'chevron-down'" :size="16" />
        </button>
      </div>
      <button v-if="props.msg.replyTo" type="button" class="reply-quote"
        :title="replySource && replySource.status !== 'recalled' ? tr('定位原消息') : undefined"
        :disabled="!replySource || replySource.status === 'recalled'"
        @click.stop="$emit('reply-to', props.msg)">
        <span class="reply-quote-label">{{ tr('引用') }}</span>
        <span class="reply-quote-sender" v-if="replyMeta.senderName" :title="replyMeta.senderName">{{ tr('{0}：', { 0: replyMeta.senderName }) }}</span>
        <span class="reply-quote-text">{{ replyMeta.text }}</span>
      </button>
    </span>
    <span v-if="showReceipt" class="receipt-slot">
      <MessageReceipt :label="receiptLabel" :at="props.msg.ts" :acknowledged="!props.isGroupConv" />
    </span>
    <!-- 附件的 offer ACK 仅表示已通知；完成结果由 FileCard / ImageBubble 展示。 -->
    <span v-if="props.msg.isMine && props.msg.kind !== 'system' && props.msg.status !== 'sent' &&
      props.msg.status !== 'unconfirmed'" class="status">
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
        v-else-if="props.msg.status === 'failed'"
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
    <button v-if="props.msg.status === 'unconfirmed'" type="button" class="text-link"
      @click="emit('resend', props.msg.id)">{{ tr('手动重发') }}</button>
  </div>
</template>

<style scoped>
/* 大字号下给表格留出一列，仍为群头像和外置回执保留独立空间。 */
.row .message-stack:has(.table-scroll),
.row.peer.continues + .row.peer .msg-avatar + .message-stack .bubble:has(.table-scroll) {
  max-width: min(86%, calc(100% - 52px));
}
.bubble .fold-toggle {
  display: flex;
  align-items: center;
  gap: 3px;
  margin-top: 6px;
  min-height: 24px;
  padding: 0;
  background: transparent;
  border: 0;
  color: var(--primary);
  font-size: var(--font-sm);
  cursor: pointer;
  user-select: none;
}
.mine .bubble .fold-toggle { color: inherit; outline-color: currentColor; }
.bubble .fold-toggle:hover { text-decoration: underline; text-underline-offset: 3px; }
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
.hint {
  font-size: 11px;
  color: var(--text-3);
  text-align: right;
  margin: 0 28px 4px 0;
}
.hint.failed {
  color: var(--danger);
}
.hint.unconfirmed {
  margin-right: 0;
  color: var(--text-2);
  font-size: 12px;
}
.hint .text-link { min-height: 24px; margin-inline-start: 6px; }
</style>
