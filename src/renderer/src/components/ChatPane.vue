<script setup lang="ts">
import ChatTextActions from './ChatTextActions.vue'
import ChatNudgeButton from './ChatNudgeButton.vue'
import { chatTextSurface, selectedChatText } from '../utils/chat-selection'
import PresenceDot from './PresenceDot.vue'
import { tr } from '../utils/i18n'
import { chatFontSize } from '../utils/appearance'
import type { ScreenState, ScreenAvailability } from '../../../shared/remote-view'
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { usePeersStore } from '../stores/peers'
import { useChatStore } from '../stores/chat'
import { useAssistantStore } from '../stores/assistant'
import type { useAssistantMemoriesStore } from '../stores/assistant-memories'
import { assistantTextLimit, isSourceRef } from '../../../shared/assistant'
import type { AssistantDraft, DraftEdit, DraftRange } from '../utils/chat-assistant'
import { useTypedDraft } from '../utils/typed-draft'
import { useGroupsStore } from '../stores/groups'
import { useTransfersStore } from '../stores/transfers'
import { splitEmojiText } from '../utils/compat-emoji'
import {
  hasClipboardText,
  normalizeClipboardText,
  readClipboardTableText,
  shouldScheduleIpcClipboardImageFallback,
  shouldSuppressNativeImageFallback,
  type ClipboardTableText
} from '../utils/clipboard'
import { emojiAdvanceWidth, fontOfStyle, setTextMeasurer } from '../utils/emoji-metrics'
import { emojiToTwemojiCode, twemojiUrl } from '../utils/twemoji-assets'
import { isImeCompositionKey } from '../utils/ime'
import { isPlainEscape } from '../utils/escape'
import { filterMentionCandidates, detectMentionInsertion, hasMentionAllToken, matchesMentionAll, parseMentionQuery, stepMentionIndex } from '../utils/mention-picker'
import {
  TABLE_PASTE_HINT_MS,
  draftWithoutTablePaste,
  tablePasteHintIntact,
  tablePasteHintText,
  type TablePasteHint
} from '../utils/table-paste'
import { listTime } from '../utils/time'
import { chatSubtitle } from '../utils/contact-identity'
import { useDirectoryStore } from '../stores/directory'
import ChatHeaderMenu from './ChatHeaderMenu.vue'
import {
  canRecallAt,
  formatRecallMenuMeta,
  isRecallMenuUrgent,
  recallRemainingMs
} from '../utils/recall'
import AvatarMark from './AvatarMark.vue'
import MessageRow from './MessageRow.vue'
import MessageTimeline from './MessageTimeline.vue'
import EmojiPicker from './EmojiPicker.vue'
import FileCabinetPanel from './FileCabinetPanel.vue'
import GroupAvatar from './GroupAvatar.vue'
import { textSizeHint, useTextDelivery } from '../utils/text-delivery'
import PantryIcon from './PantryIcon.vue'
import ChatNavigation from './ChatNavigation.vue'
import { usePendingAttachments, type PendingAttachment } from '../utils/pending-attachments'
import { useChatFileDrop } from '../utils/chat-file-drop'
import ChatCaptureButton from './ChatCaptureButton.vue'
import ChatComposer from './ChatComposer.vue'
import { chatEnterAction, chatEnterHint } from '../utils/chat-enter'
import { useChatScroll } from '../utils/use-chat-scroll'
import Win7ChatEditor from './Win7ChatEditor.vue'
import type {
  MessageView,
  PeerView,
  SettingsView,
  TransferView
} from '../../../shared/ipc'
import { IMAGE_FILE_EXTENSIONS } from '../../../shared/media'
import type { PkGame } from '../../../shared/pk'
import {
  CAPS,
  LEGACY_TEXT_LIMIT,
  MENTION_ALL,
  RECALL_WINDOW_MS,
  TEXT_TCP_LIMIT
} from '../../../shared/protocol'

const ScreenRequestDialog = defineAsyncComponent(() => import('./ScreenRequestDialog.vue'))
const GroupPanel = defineAsyncComponent(() => import('./GroupPanel.vue'))
const ForwardDialog = defineAsyncComponent(() => import('./ForwardDialog.vue'))
const FormattedEditor = defineAsyncComponent(() => import('./FormattedEditor.vue'))
const TextMessageDialog = defineAsyncComponent(() => import('./TextMessageDialog.vue'))
const ChatAssistant = defineAsyncComponent(() => import('./ChatAssistant.vue'))

const props = withDefaults(defineProps<{ win7ImeCompat?: boolean; historyOpen?: boolean; temporaryStorage?: boolean }>(), {
  win7ImeCompat: false
})

const emit = defineEmits<{ find: []; chat: [nodeId: string]; askAssistant: [convId: string] }>()
const isMac = /Mac/i.test(navigator.platform)
const findButton = ref<HTMLButtonElement | null>(null)
function revealMessages(): void {
  showMembers.value = false
  showCabinet.value = false
  showEmoji.value = false
  closePeerProfile()
}

const peersStore = usePeersStore()
const chatStore = useChatStore()
const groupsStore = useGroupsStore()
const transfersStore = useTransfersStore()
transfersStore.init()

const draft = ref('')
const { checking, notice: textNotice, choose, answer } = useTextDelivery(() => chatStore.activeConvId)
const formattedOpen = ref(false)
const formattedBusy = ref(false)
const formattedError = ref('')
const sourceMessage = ref<MessageView | null>(null)
const formattedDraft = computed({
  get: () => chatStore.activeConvId ? chatStore.drafts.getFormatted(chatStore.activeConvId) : '',
  set: (text: string) => {
    if (chatStore.activeConvId) chatStore.drafts.setFormatted(chatStore.activeConvId, text)
    formattedError.value = ''
  }
})
watch(() => chatStore.activeConvId, () => {
  formattedOpen.value = false
  formattedError.value = ''
  sourceMessage.value = null
  menuRun++
  msgMenu.value = null
}, { flush: 'sync' })
const attachments = usePendingAttachments()
const { items: pendingAttachments, busy: attachmentsSending } = attachments
const sendDisabled = computed(() => attachments.selecting.value || attachmentsSending.value || checking.value || formattedOpen.value || !canSend.value ||
  (!draft.value.trim() && !pendingAttachments.value.length) ||
  (pendingAttachments.value.length > 0 && !canSendMedia.value))
function cancelAttachments(): void { attachments.clear(); markClipboardPasteHandled(); focusInput() }
const screenState = ref<ScreenState | null>(null)
const screenAvailability = ref<ScreenAvailability | null>(null)
const screenFeedback = ref('')
const screenConfirmation = ref<{ nodeId: string; name: string; ip: string } | null>(null)
const screenRequestBusy = ref(false)
let stopScreenState: (() => void) | undefined
function receiveScreenState(state: ScreenState | null): void {
  if (state && (!screenState.value || state.revision >= screenState.value.revision)) screenState.value = state
}
async function refreshScreenAvailability(): Promise<void> {
  screenAvailability.value = await window.pantry.getScreenAvailability()
}
const screenDisabledReason = computed(() => {
  if (!peerOnline.value) return tr('对方离线，无法查看屏幕')
  if (!screenAvailability.value?.view) return screenAvailability.value?.reason || tr('正在检查屏幕协助能力')
  if (!peer.value?.caps.includes(CAPS.remoteShare)) return tr('对方当前系统暂不支持共享屏幕')
  if (screenState.value && screenState.value.phase !== 'ended' && screenState.value.peerId !== peer.value?.nodeId) return tr('请先结束当前屏幕协助')
  return ''
})
function requestScreen(): void {
  if (screenDisabledReason.value || !peer.value || screenRequestBusy.value) return
  if (screenState.value?.phase !== 'ended' && screenState.value?.peerId === peer.value.nodeId) {
    void sendScreenRequest(peer.value.nodeId, true)
    return
  }
  screenConfirmation.value = { nodeId: peer.value.nodeId, name: peerName.value, ip: peer.value.ip }
}
async function sendScreenRequest(id: string, focusOnly = false): Promise<void> {
  if (screenRequestBusy.value) return
  screenRequestBusy.value = true
  screenFeedback.value = ''
  try {
    const result = await window.pantry.requestScreen(id, focusOnly)
    if (peer.value?.nodeId !== id) return
    if (!result.ok) screenFeedback.value = result.reason === 'rate-limited' ? tr('请求过于频繁，请稍后再试') : tr('暂时无法发起屏幕协助，请检查双方状态')
  } catch { if (peer.value?.nodeId === id) screenFeedback.value = tr('暂时无法发起屏幕协助，请检查双方状态') }
  finally { screenRequestBusy.value = false; screenConfirmation.value = null }
}
const { dragging, onDragOver, onDragLeave, onDrop } = useChatFileDrop(() => canSendMedia.value, sendDropped)

const showEmoji = ref(false)
const showMembers = ref(false)
const showCabinet = ref(false)
const showMentionPicker = ref(false)
const mentionIds = ref<string[]>([])
const pendingMentionAt = ref<number | null>(null)
const mentionQuery = ref('')
const mentionActiveIndex = ref(0)
const mentionPickerEl = ref<HTMLElement | null>(null)
const {
  scrollArea, msgsContent, displayedMessages, visibleTail, onScroll, showLatest, loadingEarlier, jumpToLatest, jumpToQuote, notice, feedback
} = useChatScroll(chatStore)
defineExpose({ revealMessages, focusInput, focusFind: () => findButton.value?.focus(), visibleTail })
const inputEl = ref<HTMLTextAreaElement | null>(null)
const win7EditorEl = ref<InstanceType<typeof Win7ChatEditor> | null>(null)
const inputComposing = ref(false)
let pickerSelection: { start: number; end: number } | null = null
const peerProfileScope = ref<HTMLElement | null>(null)
const inputScrollTop = ref(0)
const textActions = ref<InstanceType<typeof ChatTextActions> | null>(null)
const msgMenu = ref<{
  x: number; y: number; msg: MessageView; selectedText: string; memory?: ReturnType<typeof memoryTarget>
} | null>(null)
let menuRun = 0
const forwardMsg = ref<MessageView | null>(null)
watch(() => sourceMessage.value?.status, status => {
  if (status === 'recalled') sourceMessage.value = null
})
watch(() => msgMenu.value?.msg.status, status => {
  if (status === 'recalled') msgMenu.value = null
})
const replyToId = ref<string | null>(null)
const replyToMeta = ref({id: '', senderName: '', text: ''})

watch([replyToId, () => chatStore.activeConvId], async ([id, convId], _old, onCleanup) => {
  replyToMeta.value = { id: '', senderName: '', text: '' }
  if (!id || !convId) return
  let current = true
  onCleanup(() => { current = false })
  const source = await chatStore.getConversationMessage(convId, id)
  if (!current) return
  replyToMeta.value = source
    ? { id, senderName: peersStore.nameOf(source.senderId) || tr('未知成员'), text: source.text }
    : { id, senderName: tr('原消息不可用'), text: '' }
})

const settings = ref<SettingsView | null>(null)
let stopSettings: (() => void) | null = null
let stopClipboardPaste: (() => void) | null = null
let clipboardImagePasteBusy = false
let clipboardImageFallbackTimer: ReturnType<typeof setTimeout> | null = null
let lastClipboardPasteHandledAt = 0
/** 粘贴代次：mark 时递增；兜底在 await 后若代次变化则放弃发送（决议 #207） */
let clipboardPasteEpoch = 0
// 历史搜索结果点图片：单击放大 / 双击定位的延时区分（决议 #74）
let peerProfileSavedTimer: ReturnType<typeof setTimeout> | null = null
const MSG_MENU_WIDTH = 128
const MSG_MENU_ITEM_HEIGHT = 32
const MSG_MENU_PADDING = 12
const MENU_MARGIN = 8
const showPeerProfile = ref(false)
const peerProfileRemark = ref('')
const peerProfileSaving = ref(false)
const peerProfileSaved = ref(false)
// 表格粘贴提示条（决议 #270）：粘贴只插入文本，发不发图片由用户决定
const tablePasteHint = ref<TablePasteHint | null>(null)
let tablePasteHintTimer: ReturnType<typeof setTimeout> | null = null
/** 提示条待发的表格素材；含 ArrayBuffer，不进 store、不经 IPC */
let tablePastePayload: {
  rawText: string
  meta: ClipboardTableText
  imageBytes: ArrayBuffer | null
  imageExt: string
} | null = null
const tablePasteHintLabel = computed(() =>
  tablePasteHintText(tablePasteHint.value?.oversize ?? false)
)
const CLIPBOARD_NATIVE_FALLBACK_DELAY_MS = 80
const TABLE_RENDER_MAX_COL_WIDTH = 220
const TABLE_RENDER_MIN_COL_WIDTH = 56
const TABLE_RENDER_PAD_X = 10
const TABLE_RENDER_ROW_HEIGHT = 28
const isGroup = computed(() => chatStore.activeConv?.type === 'group')

// 文件柜入口（决议 #273）：只在私聊出现；拿不到就明确说明原因，不给"点了没反应"的按钮
const cabinetDisabledReason = computed(() => {
  const p = peer.value
  if (!p) return tr('对方资料还没同步到')
  if (!p.online) return tr('对方离线')
  if (!p.caps.includes(CAPS.fileCabinet)) return tr('对方版本不支持文件柜')
  return ''
})
const cabinetTitle = computed(() => cabinetDisabledReason.value || tr('文件柜'))

function toggleCabinet(closeMenu: () => void): void {
  if (cabinetDisabledReason.value) return
  closeMenu()
  showCabinet.value = !showCabinet.value
  if (showCabinet.value) showMembers.value = false
}
const group = computed(() =>
  isGroup.value && chatStore.activeConv
    ? (groupsStore.byId[chatStore.activeConv.peerId] ?? null)
    : null
)
const peer = computed(() => {
  const conv = chatStore.activeConv
  if (!conv || conv.type === 'group') return null
  return peersStore.byId(conv.peerId) ?? null
})
const peerName = computed(() => {
  if (isGroup.value) return group.value?.name ?? tr('讨论组')
  return peer.value ? peer.value.remark || peer.value.nick : tr('未知节点')
})
const directory = useDirectoryStore()
const subtitle = computed(() => peer.value && chatSubtitle(peerName.value, peer.value, directory.identities.get(peer.value)))
const peerOnline = computed(() => peer.value?.online ?? false)
/** 群：成员才可发；单聊：文本随时可发（离线走补发） */
const canSend = computed(() => (isGroup.value ? (group.value?.amMember ?? false) : true))
const onlineGroupRecipientCount = computed(() => {
  if (!group.value) return 0
  let count = 0
  for (const id of group.value.members) {
    if (id === chatStore.selfId) continue
    if (peersStore.byId(id)?.online) count += 1
  }
  return count
})
const canSendMedia = computed(() =>
  isGroup.value ? canSend.value && onlineGroupRecipientCount.value > 0 : peerOnline.value
)
const canSendPk = computed(() =>
  isGroup.value ? canSend.value && onlineGroupRecipientCount.value > 0 : peerOnline.value
)
const pkDisabledReason = computed(() => {
  if (!canSend.value) return tr('你已不在该讨论组，无法发言')
  return tr(isGroup.value ? '有其他群成员在线时才能猜拳或掷骰子' : '对方上线后即可猜拳或掷骰子')
})
const mediaDisabledReason = computed(() => {
  if (canSendMedia.value) return undefined
  if (!canSend.value) return tr('你已不在该讨论组，无法发言')
  return tr(isGroup.value ? '有其他群成员在线时才能发送附件' : '对方离线，附件暂不能发送')
})
const mentionMembers = computed(() =>
  group.value ? group.value.members.filter((id) => id !== chatStore.selfId) : []
)
/** 候选展示名：真实成员用备注优先显示名，保留值用文案（决议 #318） */
function mentionLabel(id: string): string {
  return id === MENTION_ALL ? tr('所有人') : peersStore.nameOf(id)
}
// 键盘导航 + 实时过滤（决议 #318）：分别匹配备注与昵称，显示名（备注优先）不变。
// @所有人（决议 #318）仅在查询命中「所有人 / 全体 / all / everyone」时作为首项出现
const mentionCandidates = computed(() => {
  const members = filterMentionCandidates(
    mentionMembers.value,
    (id) => {
      const p = peersStore.byId(id)
      return p ? [p.remark, p.nick] : [peersStore.nameOf(id)]
    },
    mentionQuery.value
  )
  return matchesMentionAll(mentionQuery.value) ? [MENTION_ALL, ...members] : members
})
const inputPlaceholder = computed(() => {
  if (!canSend.value) return tr('你已不在该讨论组，无法发言')
  return tr('输入消息…')
})
const sendKeyHint = computed(() => chatEnterHint(settings.value?.sendKey, isMac))
const draftEmojiParts = computed(() => splitEmojiText(draft.value, 512))
// Win7 由系统字体 contenteditable 直接承载 Twemoji 原子节点，不再启用 textarea 镜像（决议 #262）。
const draftUsesEmojiMirror = computed(() =>
  !props.win7ImeCompat && draftEmojiParts.value.some((part) => part.emoji)
)
/** textarea 的实际 font（measureText 用）；为空时镜像退化为原字符渲染，宽度天然一致 */
const inputFont = ref('')
/** PantryEmojiBlank 加载完成后 +1：清测量缓存并强制镜像重算（决议 #56） */
const fontEpoch = ref(0)
interface MirrorPart {
  text: string
  emoji: boolean
  width: number
  src: string
}
// 镜像层 emoji 的占位宽度 = textarea 字体下该字符的真实 advance 宽度（决议 #48 对齐修正；
// PantryEmojiBlank 生效后测量值恒为 1.3em，决议 #56）
const draftMirrorParts = computed<MirrorPart[]>(() => {
  void fontEpoch.value
  return draftEmojiParts.value.map((part) => {
    if (!part.emoji || !inputFont.value) return { ...part, width: 0, src: '' }
    return {
      ...part,
      width: emojiAdvanceWidth(part.text, inputFont.value),
      src: twemojiUrl(emojiToTwemojiCode(part.text))
    }
  })
})

function refreshInputFont(): void {
  const ta = inputEl.value
  inputFont.value = ta ? fontOfStyle(getComputedStyle(ta)) : ''
}
watch([inputEl, chatFontSize, draftUsesEmojiMirror], refreshInputFont, { flush: 'post' })

function onDocumentPointerDown(event: MouseEvent): void {
  const target = event.target
  if (!(target instanceof Node)) return
  if (showPeerProfile.value && !peerProfileScope.value?.contains(target)) closePeerProfile()
}

function onEscape(event: KeyboardEvent): void {
  if (!isPlainEscape(event, inputComposing.value) || document.querySelector('[aria-modal="true"]')) return
  if (msgMenu.value) msgMenu.value = null
  else if (showMentionPicker.value) closeMentionPicker()
  else if (showPeerProfile.value) closePeerProfile()
  else if (!props.historyOpen && attachments.selecting.value) attachments.selecting.value = false
  else if (assistantEl.value?.escape()) return event.preventDefault()
  else if (!props.historyOpen && pendingAttachments.value.length && !attachmentsSending.value) cancelAttachments()
  else return
  event.preventDefault()
}

onMounted(async () => {
  stopScreenState = window.pantry.onScreenState(receiveScreenState)
  void window.pantry.getScreenState().then(receiveScreenState)
  void refreshScreenAvailability()
  window.addEventListener('focus', refreshScreenAvailability)
  document.addEventListener('keydown', onEscape)
  document.addEventListener('mousedown', onDocumentPointerDown)
  document.addEventListener('selectionchange', syncMentionQuery)
  // 空白字形字体就绪前测得的是系统字符宽——就绪后清缓存重测，镜像槽宽收敛到 1.3em
  void document.fonts
    ?.load('14px PantryEmojiBlank')
    .catch(() => undefined)
    .then(() => {
      setTextMeasurer(null)
      fontEpoch.value += 1
    })
  settings.value = await window.pantry.getSettings()
  stopSettings = window.pantry.onSettingsUpdated((next) => {
    settings.value = next
  })
  stopClipboardPaste = window.pantry.onClipboardPasteImage(() => {
    if (formattedOpen.value || textNotice.value || sourceMessage.value) return
    // 任一 input/textarea 有焦点时由 onPaste 独占（决议 #207）；IPC 兜底仅服务
    // 焦点不在可编辑输入时（如点在消息区按 Ctrl+V）。
    if (!shouldScheduleIpcClipboardImageFallback(document.activeElement)) return
    if (canSendMedia.value) scheduleClipboardImageFallback()
  })
})

onUnmounted(() => {
  menuRun++
  attachments.clear()
  markClipboardPasteHandled()
  stopScreenState?.()
  window.removeEventListener('focus', refreshScreenAvailability)
  document.removeEventListener('keydown', onEscape)
  document.removeEventListener('mousedown', onDocumentPointerDown)
  document.removeEventListener('selectionchange', syncMentionQuery)
  if (peerProfileSavedTimer) clearTimeout(peerProfileSavedTimer)
  clearTablePasteHint()
  stopRecallCountdownTimer()
  if (clipboardImageFallbackTimer) clearTimeout(clipboardImageFallbackTimer)
  stopSettings?.()
  stopClipboardPaste?.()
})

watch(
  () => chatStore.activeConv?.peerId,
  (id) => {
    screenFeedback.value = ''
    showMembers.value = false
    // 文件柜面板跟着会话走：留着会直接挂到新对端身上，对方离线 / 不支持时
    // 顶部按钮已经灰掉、面板却还开着报错，状态自相矛盾（决议 #278）
    showCabinet.value = false
    showEmoji.value = false
    closeMentionPicker()
    closePeerProfile()
    clearTablePasteHint()
    if (isGroup.value && id) void groupsStore.ensure(id)
  },
  { immediate: true }
)

watch(() => chatStore.activeConvId, (convId, _old, onCleanup) => {
  attachments.clear()
  markClipboardPasteHandled()
  if (convId) {
    onCleanup(chatStore.drafts.bind(convId, { draft, mentionIds, replyToId, attachments }))
  } else {
    draft.value = ''
    mentionIds.value = []
    replyToId.value = null
  }
}, { immediate: true, flush: 'sync' })

watch(draft, (next, prev) => {
  if (draftUsesEmojiMirror.value) void nextTick(syncInputMirrorScroll)
  // 用户一改草稿，捕获的表格素材就与输入框对不上了，直接收起提示条（决议 #270）
  if (tablePasteHint.value && !tablePasteHintIntact(draft.value, tablePasteHint.value)) {
    clearTablePasteHint()
  }
  // 中文输入法上屏的 @ 在 keydown 会被 IME 保护拦下，改从输入值变化识别（决议 #318）
  if (openMentionFromInsertion(prev, next)) return
  // 草稿变化后复核 @ 令牌：查询实时过滤，删掉 @ 或输入空白即收起（决议 #318）
  if (showMentionPicker.value) void nextTick(syncMentionQuery)
})

watch(
  () => [peer.value?.nodeId ?? '', peer.value?.remark ?? ''] as const,
  () => {
    if (showPeerProfile.value) return
    peerProfileRemark.value = peer.value?.remark ?? ''
    peerProfileSaved.value = false
  }
)

const draftBytes = computed(() => new TextEncoder().encode(draft.value.trim()).length)
const sizeHint = computed(() => textSizeHint(draftBytes.value))
const overLimit = computed(() => draftBytes.value > TEXT_TCP_LIMIT)

function closePeerProfile(): void {
  showPeerProfile.value = false
  peerProfileSaving.value = false
  peerProfileSaved.value = false
  if (peerProfileSavedTimer) {
    clearTimeout(peerProfileSavedTimer)
    peerProfileSavedTimer = null
  }
}

function openPeerProfile(): void {
  const current = peer.value
  if (!current) return
  peerProfileScope.value?.querySelector('button')?.focus({ preventScroll: true })
  showEmoji.value = false
  peerProfileRemark.value = current.remark
  peerProfileSaved.value = false
  showPeerProfile.value = true
}

function togglePeerProfile(): void {
  if (showPeerProfile.value) {
    closePeerProfile()
    return
  }
  openPeerProfile()
}

function peerOrgPath(p: PeerView): string {
  return [p.company, p.dept, p.team].filter(Boolean).join(' / ') || tr('未分组')
}

function peerPlatformLabel(platform: PeerView['platform']): string {
  if (platform === 'win') return 'Windows'
  if (platform === 'mac') return 'macOS'
  return 'Linux'
}

function peerLastSeenLabel(p: PeerView): string {
  if (p.online) return tr('当前在线')
  if (!p.lastSeen) return tr('离线')
  return listTime(p.lastSeen)
}

async function savePeerProfileRemark(): Promise<void> {
  const current = peer.value
  if (!current || peerProfileSaving.value) return
  const next = peerProfileRemark.value.trim()
  peerProfileSaving.value = true
  try {
    await window.pantry.setPeerRemark(current.nodeId, next)
    peerProfileRemark.value = next
    peerProfileSaved.value = true
    if (peerProfileSavedTimer) clearTimeout(peerProfileSavedTimer)
    peerProfileSavedTimer = setTimeout(() => {
      peerProfileSaved.value = false
      peerProfileSavedTimer = null
    }, 1500)
  } finally {
    peerProfileSaving.value = false
  }
}

async function sendStickerById(stickerId: string): Promise<void> {
  showEmoji.value = false
  await chatStore.sendSticker(stickerId)
}

function inputSelectionRange(): { start: number; end: number } {
  if (props.win7ImeCompat) {
    return win7EditorEl.value?.selectionRange() ?? {
      start: draft.value.length,
      end: draft.value.length
    }
  }
  const textarea = inputEl.value
  const start = textarea?.selectionStart ?? draft.value.length
  return { start, end: textarea?.selectionEnd ?? start }
}

function focusInput(): void {
  if (props.win7ImeCompat) win7EditorEl.value?.focus()
  else inputEl.value?.focus()
}

function setInputSelection(start: number, end = start): void {
  if (props.win7ImeCompat) {
    win7EditorEl.value?.setSelectionRange(start, end)
    return
  }
  if (inputEl.value) {
    inputEl.value.selectionStart = start
    inputEl.value.selectionEnd = end
  }
}

const assistant = useAssistantStore()
const assistantEl = ref<InstanceType<typeof ChatAssistant> | null>(null)
const assistantEnabled = computed(() => assistant.settings.enabled && !!chatStore.activeConvId &&
  !assistant.settings.excluded.includes(chatStore.activeConvId))
const learning = useTypedDraft(draft, inputComposing, () => {
  if (!assistantEnabled.value || !assistant.settings.learnStyle || props.temporaryStorage ||
      !chatStore.selfId || replyToId.value || forwardMsg.value || mentionIds.value.length || showMentionPicker.value ||
      formattedOpen.value || formattedDraft.value || pendingAttachments.value.length) return
  return { revision: assistant.settings.revision, convId: chatStore.activeConvId, self: chatStore.selfId, win7: props.win7ImeCompat }
})
const assistantBlocked = computed(() => inputComposing.value || formattedOpen.value || formattedBusy.value ||
  attachmentsSending.value || attachments.selecting.value || checking.value || !!tablePasteHint.value ||
  !!textNotice.value || !!forwardMsg.value || !!sourceMessage.value || showMentionPicker.value || showEmoji.value ||
  showMembers.value || showCabinet.value || showPeerProfile.value || dragging.value || !!screenConfirmation.value)
const draftVersion = ref(0)
let savedRange: DraftRange | undefined
// 只在启用时跟踪。即使切回原会话、删掉刚输入的内容，旧的写入许可也不能复用。
watch(() => assistantEnabled.value && [
  chatStore.activeConvId, chatStore.selfId, draft.value, replyToId.value, pendingAttachments.value,
  formattedOpen.value, formattedDraft.value, props.win7ImeCompat, inputComposing.value,
  ...mentionIds.value.map(id => [id, mentionLabel(id)])
], () => {
  draftVersion.value++
  savedRange = undefined
}, { flush: 'sync' })

function rememberWin7Selection(): void {
  if (assistantEnabled.value && !inputComposing.value) savedRange = inputSelectionRange()
}

function readAssistantDraft(): AssistantDraft | null {
  if (!assistantEnabled.value || assistantBlocked.value || !canSend.value || props.historyOpen) return null
  const editor = props.win7ImeCompat ? win7EditorEl.value?.$el : inputEl.value
  if (!editor || (inputEl.value && inputEl.value.value !== draft.value)) return null
  const selection = props.win7ImeCompat && savedRange && document.activeElement !== editor
    ? savedRange : inputSelectionRange()
  return {
    version: draftVersion.value, text: draft.value, ...selection,
    mentions: mentionIds.value.flatMap(id => id === MENTION_ALL ? ['@所有人', '@Everyone'] : ['@' + mentionLabel(id)])
  }
}

// 助手仅持有普通草稿的写入能力。提及 ID、引用、附件和格式化草稿均由原编辑器持有。
function writeAssistantDraft(expected: AssistantDraft, edit: DraftEdit, undo: boolean): number | null {
  const current = readAssistantDraft()
  if (!current || current.version !== expected.version || current.text !== expected.text ||
      (!undo && (current.start !== expected.start || current.end !== expected.end))) return null
  learning.reset()
  draft.value = edit.text
  const version = draftVersion.value
  void nextTick(() => {
    if (version !== draftVersion.value || !assistantEl.value || assistantBlocked.value) return
    focusInput()
    setInputSelection(edit.start, edit.end)
  })
  return version
}

function assistSelectedMessage(): void {
  const message = msgMenu.value?.msg
  msgMenu.value = null
  if (message && !message.isMine && canQuoteMessage(message)) assistantEl.value?.reply(message)
}

function onWin7EditorValue(value: string): void {
  draft.value = value
}

function toggleEmoji(open: boolean): void {
  pickerSelection = open && props.win7ImeCompat ? inputSelectionRange() : null
  showEmoji.value = open
}
function insertEmoji(emoji: string): void {
  const { start, end } = pickerSelection ?? inputSelectionRange()
  if (pickerSelection) pickerSelection = { start: start + emoji.length, end: start + emoji.length }
  draft.value = draft.value.slice(0, start) + emoji + draft.value.slice(end)
  void nextTick(() => {
    focusInput()
    setInputSelection(start + emoji.length)
  })
}

function syncInputMirrorScroll(): void {
  inputScrollTop.value = props.win7ImeCompat
    ? (win7EditorEl.value?.scrollTop() ?? 0)
    : (inputEl.value?.scrollTop ?? 0)
}

function insertNewline(): void {
  const { start, end } = inputSelectionRange()
  draft.value = draft.value.slice(0, start) + '\n' + draft.value.slice(end)
  void nextTick(() => {
    focusInput()
    setInputSelection(start + 1)
  })
}

/** 在光标处插入文本，返回插入起点（表格粘贴提示条要靠它把这段摘回来） */
function insertTextAtCursor(text: string): number {
  const { start, end } = inputSelectionRange()
  draft.value = draft.value.slice(0, start) + text + draft.value.slice(end)
  void nextTick(() => {
    focusInput()
    setInputSelection(start + text.length)
  })
  return start
}

async function submitAttachment(item: PendingAttachment, valid: () => boolean): Promise<boolean> {
  if (!valid() || !canSendMedia.value) return false
  if (item.path) {
    // 确认后才申请一次性授权；每次 await 后复核会话/取消代次。
    const paths = await grantLocalFilePaths([item.path])
    if (!valid() || !canSendMedia.value || paths.length !== 1) return false
    return item.image ? chatStore.sendImagePath(paths[0]) : chatStore.sendFilePaths(paths)
  }
  if (!item.file) return false
  const bytes = await item.file.arrayBuffer()
  if (!valid() || !canSendMedia.value) return false
  return chatStore.sendImageBytes(item.name, bytes)
}

async function send(): Promise<void> {
  const convId = chatStore.activeConvId
  if (!convId || sendDisabled.value) return
  const text = draft.value.trim()
  const originalDraft = draft.value
  const mentions = isGroup.value
    ? [...new Set(mentionIds.value)].filter((id) =>
        id === MENTION_ALL
          ? hasMentionAllToken(text)
          : text.includes(`@${peersStore.nameOf(id)}`)
      )
    : []
  const id = replyToId.value || undefined
  const delivery = draftBytes.value > LEGACY_TEXT_LIMIT ? await choose(originalDraft, mentions, id) : 'text'
  if (delivery === 'cancel' || chatStore.activeConvId !== convId || draft.value !== originalDraft ||
      (replyToId.value || undefined) !== id || !canSend.value || (delivery === 'file' && !canSendMedia.value)) return
  await attachments.send(submitAttachment, text ? () => {
    const revision = learning.revision()
    // 同步摘下本次文字，发送期间继续输入不会带着已发正文再发一次。
    draft.value = ''
    mentionIds.value = []
    closeMentionPicker()
    replyToId.value = null
    return chatStore.drafts.sendText(convId, { text: originalDraft, mentionIds: mentions, replyToId: id }, () => {
      if (delivery === 'file') return chatStore.sendTextFile(convId, originalDraft)
      if (revision === undefined) return chatStore.send(text, mentions, id)
      return chatStore.send(text, mentions, id, undefined, revision)
    })
  } : undefined)
  if (attachments.failed.value && !pendingAttachments.value.length && draft.value && chatStore.activeConvId === convId) textNotice.value = 'failed'
}

function openFormatted(): void {
  closeMentionPicker()
  toggleEmoji(false)
  markClipboardPasteHandled()
  formattedError.value = ''
  formattedOpen.value = true
}

function closeFormatted(): void {
  formattedOpen.value = false
  void nextTick(focusInput)
}

async function sendFormatted(): Promise<void> {
  const convId = chatStore.activeConvId
  const text = formattedDraft.value
  if (!convId || !canSend.value || formattedBusy.value || !text.trim()) return
  formattedBusy.value = true
  formattedError.value = ''
  try {
    const delivery = await choose(text, [], undefined, 'markdown')
    if (delivery === 'cancel' || !formattedOpen.value || chatStore.activeConvId !== convId ||
        formattedDraft.value !== text || !canSend.value) return
    const sent = delivery === 'file'
      ? canSendMedia.value && await chatStore.sendTextFile(convId, text)
      : await chatStore.send(text, [], undefined, 'markdown')
    if (!sent) {
      if (chatStore.activeConvId === convId) formattedError.value = tr('草稿已保留，请检查会话状态后重试。')
      return
    }
    if (chatStore.drafts.getFormatted(convId) === text) chatStore.drafts.setFormatted(convId, '')
    if (chatStore.activeConvId === convId) closeFormatted()
  } catch {
    if (chatStore.activeConvId === convId) formattedError.value = tr('草稿已保留，请检查会话状态后重试。')
  } finally {
    formattedBusy.value = false
  }
}

async function sendClipboardImageFallback(event?: Event): Promise<boolean> {
  if (clipboardImagePasteBusy) return false
  clipboardImagePasteBusy = true
  const epoch = clipboardPasteEpoch
  try {
    const bytes = await window.pantry.readImageFromClipboard()
    // await 期间若 onPaste 已 mark（代次前进），放弃发送，避免双通道各发一张
    if (epoch !== clipboardPasteEpoch) return false
    if (!bytes) return false
    event?.preventDefault()
    markClipboardPasteHandled()
    attachments.add(new Blob([bytes], { type: 'image/png' }), tr('粘贴图片.png'))
    return true
  } finally {
    clipboardImagePasteBusy = false
  }
}

function markClipboardPasteHandled(): void {
  clipboardPasteEpoch += 1
  lastClipboardPasteHandledAt = Date.now()
  if (clipboardImageFallbackTimer) {
    clearTimeout(clipboardImageFallbackTimer)
    clipboardImageFallbackTimer = null
  }
}

function scheduleClipboardImageFallback(): void {
  if (shouldSuppressNativeImageFallback(lastClipboardPasteHandledAt)) return
  if (clipboardImageFallbackTimer) clearTimeout(clipboardImageFallbackTimer)
  clipboardImageFallbackTimer = setTimeout(() => {
    clipboardImageFallbackTimer = null
    if (shouldSuppressNativeImageFallback(lastClipboardPasteHandledAt) || !canSendMedia.value) return
    void sendClipboardImageFallback()
  }, CLIPBOARD_NATIVE_FALLBACK_DELAY_MS)
}

async function sendPk(game: PkGame): Promise<void> {
  if (!canSendPk.value) return
  await chatStore.sendPk(game)
}

/** 输入值里出现新插入的 @/＠ 时打开面板；中文输入法下不经过按键分流（决议 #318） */
function openMentionFromInsertion(prev: string, next: string): boolean {
  if (!isGroup.value || !canSend.value || mentionMembers.value.length === 0) return false
  const at = detectMentionInsertion(prev, next, inputSelectionRange().start)
  if (at === null) return false
  pendingMentionAt.value = at
  mentionQuery.value = ''
  mentionActiveIndex.value = 0
  showMentionPicker.value = true
  return true
}

/** 收起 @ 面板并复位键盘导航状态（决议 #318） */
function closeMentionPicker(): void {
  showMentionPicker.value = false
  pendingMentionAt.value = null
  mentionQuery.value = ''
  mentionActiveIndex.value = 0
}

/** 复核 @ 到光标之间的令牌：查询实时过滤，令牌失效（删 @ / 越界 / 空白）即收起 */
function syncMentionQuery(): void {
  if (!showMentionPicker.value || inputComposing.value) return
  const at = pendingMentionAt.value
  if (at === null) {
    closeMentionPicker()
    return
  }
  const { start, end } = inputSelectionRange()
  const query = start === end ? parseMentionQuery(draft.value, at, start) : null
  if (query === null) {
    closeMentionPicker()
    return
  }
  if (query === mentionQuery.value) return
  mentionQuery.value = query
  mentionActiveIndex.value = 0
}

function scrollMentionActiveIntoView(): void {
  mentionPickerEl.value?.querySelector('button.active')?.scrollIntoView({ block: 'nearest' })
}

function moveMentionActive(delta: 1 | -1): void {
  const total = mentionCandidates.value.length
  if (total === 0) return
  mentionActiveIndex.value = stepMentionIndex(mentionActiveIndex.value, delta, total)
  void nextTick(scrollMentionActiveIntoView)
}

function confirmMention(): void {
  const candidates = mentionCandidates.value
  if (candidates.length === 0) return
  const index = Math.min(Math.max(mentionActiveIndex.value, 0), candidates.length - 1)
  insertMention(candidates[index])
}

function onKeydown(event: KeyboardEvent): void {
  if (isImeCompositionKey(event, inputComposing.value)) return
  // 原生选区事件可能尚未派发：每次按键先校验，尤其不能让 Enter 使用旧候选。
  syncMentionQuery()
  if (event.key === '@' && isGroup.value && canSend.value && mentionMembers.value.length > 0) {
    pendingMentionAt.value = inputSelectionRange().start
    mentionQuery.value = ''
    mentionActiveIndex.value = 0
    showMentionPicker.value = true
    return
  }
  if (showMentionPicker.value) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (mentionCandidates.value.length > 0) {
        event.preventDefault()
        moveMentionActive(event.key === 'ArrowDown' ? 1 : -1)
      }
      return
    }
    if (event.key === 'Enter' && mentionCandidates.value.length > 0 && !event.shiftKey) {
      event.preventDefault()
      confirmMention()
      return
    }
  }
  if (event.key !== 'Enter') return
  const action = chatEnterAction(event, settings.value?.sendKey, props.win7ImeCompat)
  if (action === 'native') return
  event.preventDefault()
  if (action === 'send') {
    // 按住 Enter 确认助手的「输入」后，焦点会回到这里。必须松开再按才能发送。
    if (!event.repeat) void send()
  } else insertNewline()
}

function onInputCompositionStart(event: CompositionEvent): void {
  learning.start(event)
  inputComposing.value = true
}

function onInputCompositionEnd(): void {
  inputComposing.value = false
}

function insertMention(nodeId: string): void {
  if (inputComposing.value) return
  syncMentionQuery()
  if (!showMentionPicker.value || !mentionCandidates.value.includes(nodeId)) return
  const name = mentionLabel(nodeId)
  const at = pendingMentionAt.value ?? draft.value.length
  // 光标在查询串中间时替换整个令牌，保留其后的空白与正文。
  const end = at + 1 + (draft.value.slice(at + 1).match(/^\S*/)?.[0].length ?? 0)
  draft.value = `${draft.value.slice(0, at)}@${name} ${draft.value.slice(end)}`
  mentionIds.value = [...new Set([...mentionIds.value, nodeId])]
  closeMentionPicker()
  void nextTick(() => {
    const pos = at + name.length + 2
    focusInput()
    setInputSelection(pos)
  })
}

function canCopyMessage(msg: MessageView): boolean {
  return msg.kind === 'text' && msg.status !== 'recalled'
}

function isRecallableMediaKind(msg: MessageView): boolean {
  return msg.kind === 'image' || msg.kind === 'file'
}

function messageTransferIds(msg: MessageView): string[] {
  const ref = msg.fileRef
  if (!ref) return []
  return ref.transferIds && ref.transferIds.length > 0 ? ref.transferIds : [ref.transferId]
}

function messageTransfers(msg: MessageView): TransferView[] {
  return messageTransferIds(msg)
    .map((id) => transfersStore.byId[id])
    .filter((item): item is TransferView => !!item)
}

function peerSupportsMediaRecall(peerId: string): boolean {
  return (peersStore.byId(peerId)?.caps ?? []).includes(CAPS.mediaRecall)
}

function mediaPeersSupportRecall(msg: MessageView): boolean {
  const transfers = messageTransfers(msg)
  if (transfers.length > 0) {
    return transfers.every((transfer) => peerSupportsMediaRecall(transfer.peerId))
  }
  if (msg.convId.startsWith('single:')) return peerSupportsMediaRecall(msg.convId.slice(7))
  return false
}

function mediaRecallDisabledReason(msg: MessageView): string {
  if (!isRecallableMediaKind(msg)) return ''
  if (!mediaPeersSupportRecall(msg)) return tr('不可用')
  if (msg.kind !== 'file') return ''
  const transfers = messageTransfers(msg)
  if (transfers.length === 0) return tr('不可用')
  if (transfers.some((transfer) => transfer.status === 'done')) {
    return msg.convId.startsWith('group:') ? tr('部分已接收') : tr('已接收')
  }
  return ''
}

function canRecallMessageAt(msg: MessageView, nowTs: number): boolean {
  if (!isRecallableKind(msg)) return false
  return canRecallAt(nowTs, msg.ts, RECALL_WINDOW_MS, mediaRecallDisabledReason(msg))
}

function canRecallMessage(msg: MessageView): boolean {
  return canRecallMessageAt(msg, Date.now())
}

/** 撤回项是否出现在右键菜单（不含时间判断）：超时也显示，变灰提示"超时"（决议 #63） */
function isRecallableKind(msg: MessageView): boolean {
  return (
    msg.isMine &&
    (msg.kind === 'text' || msg.kind === 'pk' || isRecallableMediaKind(msg)) &&
    msg.status !== 'recalled'
  )
}

// 撤回倒计时时间源（决议 #63/#188/#251）：仅在通用菜单打开期间驱动右侧 mm:ss 实时递减
const recallMenuNowTs = ref(Date.now())
let recallCountdownTimer: ReturnType<typeof setInterval> | null = null

function startRecallCountdownTimer(): void {
  if (recallCountdownTimer) return
  recallMenuNowTs.value = Date.now()
  recallCountdownTimer = setInterval(() => (recallMenuNowTs.value = Date.now()), 500)
}

function stopRecallCountdownTimer(): void {
  if (!recallCountdownTimer) return
  clearInterval(recallCountdownTimer)
  recallCountdownTimer = null
}

function recallRemainingFor(msg: MessageView, nowTs = recallMenuNowTs.value): number {
  return recallRemainingMs(nowTs, msg.ts, RECALL_WINDOW_MS)
}

function recallButtonMetaFor(msg: MessageView, nowTs = recallMenuNowTs.value): string {
  return formatRecallMenuMeta(recallRemainingFor(msg, nowTs), mediaRecallDisabledReason(msg))
}
const recallButtonMeta = computed(() => {
  const msg = msgMenu.value?.msg
  return msg ? recallButtonMetaFor(msg) : ''
})
const recallButtonDisabled = computed(() => {
  const msg = msgMenu.value?.msg
  return !msg || !canRecallMessageAt(msg, recallMenuNowTs.value)
})
const recallButtonUrgent = computed(() => {
  const msg = msgMenu.value?.msg
  if (!msg) return false
  return isRecallMenuUrgent(recallRemainingFor(msg), mediaRecallDisabledReason(msg))
})

watch(msgMenu, (menu) => {
  if (menu) startRecallCountdownTimer()
  else stopRecallCountdownTimer()
})

function canForwardMessage(msg: MessageView): boolean {
  return msg.status !== 'recalled' && msg.kind !== 'system' && msg.kind !== 'pk'
}

function canQuoteMessage(msg: MessageView): boolean {
  return msg.kind === 'text' && msg.status !== 'recalled'
}

function quoteSelectedMessage(): void {
  const msg = msgMenu.value?.msg
  msgMenu.value = null
  if (!msg || !canQuoteMessage(msg)) return
  replyToId.value = String(msg.id)
}

// 只在第一次右键可记住的原话时读取个人记忆。复制选区、折叠预览和 Markdown 展示均不改变来源。
const memories = shallowRef<ReturnType<typeof useAssistantMemoriesStore>>()
const memoryLoadFailed = ref(false)

function memoryTarget(msg: MessageView) {
  if (!assistantEnabled.value || props.temporaryStorage || msg.kind !== 'text' || msg.status !== 'sent' ||
      msg.text.length > assistantTextLimit || !msg.text.trim()) return
  const { convId, id: msgId, seq, ts, text, senderId, isMine } = msg
  const source = { convId, msgId, seq, ts }
  if (!isSourceRef(source) || seq < 1) return

  const run = menuRun, page = chatStore.openScrollRun, self = chatStore.selfId
  const revision = assistant.settings.revision
  const current = () => {
    if (run !== menuRun || page !== chatStore.openScrollRun || self !== chatStore.selfId ||
        revision !== assistant.settings.revision || !assistantEnabled.value || props.temporaryStorage) return false
    if (chatStore.activeConvId !== convId || chatStore.pendingRemoval?.convId === convId ||
        chatStore.getCachedMessage(convId, msgId) !== msg) return false
    // 同一条缓存会原位更新，仍需核对右键时的原文和发言人。
    return msg.kind === 'text' && msg.status === 'sent' && msg.convId === convId && msg.id === msgId &&
      msg.seq === seq && msg.ts === ts && msg.senderId === senderId && msg.isMine === isMine && msg.text === text
  }
  if (current()) return { source, current }
}

async function loadMemories(): Promise<void> {
  const target = msgMenu.value?.memory
  if (!target?.current()) return
  memoryLoadFailed.value = false
  try {
    const { useAssistantMemoriesStore } = await import('../stores/assistant-memories')
    if (msgMenu.value?.memory !== target || !target.current()) return
    const store = useAssistantMemoriesStore()
    memories.value = store
    if (store.error && !store.busy) {
      await store.load()
      if (store.error && msgMenu.value?.memory === target && target.current()) feedback(store.error)
    }
  } catch {
    if (msgMenu.value?.memory !== target || !target.current()) return
    memoryLoadFailed.value = true
    feedback(tr('记忆读取失败，请重试'))
  }
}

const memoryAction = computed(() => {
  const target = msgMenu.value?.memory
  if (!target?.current()) return
  const store = memories.value
  if (store?.busy) return 'loading'
  if (memoryLoadFailed.value || store?.error) return 'retry'
  if (!store) return 'loading'
  return store.find(target.source) ? 'forget' : 'remember'
})

async function updateMemory(): Promise<void> {
  const target = msgMenu.value?.memory
  const action = memoryAction.value
  if (!target || !action || action === 'loading') return
  if (action === 'retry') return loadMemories()
  const store = memories.value
  if (!store || store.busy || !target.current()) return
  msgMenu.value = null
  const ok = await store.act(action, target.source).catch(() => false)
  if (!target.current()) return
  if (!ok) feedback(store.error || tr('保存失败，请重试。'))
  else feedback(action === 'remember' ? tr('已记住这条消息') : tr('已从记忆中移除，聊天记录和待办不变'))
}

function messageMenuItemCount(msg: MessageView): number {
  return (
    Number(canCopyMessage(msg)) +
    (canCopyMessage(msg) && msg.format === 'markdown' ? 2 : 0) +
    Number(canForwardMessage(msg)) +
    Number(isRecallableKind(msg)) +
    Number(canQuoteMessage(msg) && !msg.isMine) * (assistantEnabled.value ? 2 : 1)
  )
}

function clampMenuPosition(
  event: MouseEvent,
  width: number,
  height: number
): { x: number; y: number } {
  const maxX = Math.max(MENU_MARGIN, window.innerWidth - width - MENU_MARGIN)
  const maxY = Math.max(MENU_MARGIN, window.innerHeight - height - MENU_MARGIN)
  return {
    x: Math.max(MENU_MARGIN, Math.min(event.clientX, maxX)),
    y: Math.max(MENU_MARGIN, Math.min(event.clientY, maxY))
  }
}

function openMessageMenu(event: MouseEvent, msg: MessageView): void {
  menuRun++
  const memory = memoryTarget(msg)
  const itemCount = messageMenuItemCount(msg) + Number(!!memory)
  if (itemCount === 0) return
  const pos = clampMenuPosition(
    event,
    MSG_MENU_WIDTH,
    itemCount * MSG_MENU_ITEM_HEIGHT + MSG_MENU_PADDING
  )
  textActions.value?.close()
  const surface = chatTextSurface(event.target)
  msgMenu.value = { ...pos, msg, memory, selectedText: surface ? selectedChatText(surface) : '' }
  if (memory && (!memories.value || memories.value.error)) void loadMemories()
}

async function copySelectedMessage(source = false): Promise<void> {
  const menu = msgMenu.value
  msgMenu.value = null
  if (!menu || !canCopyMessage(menu.msg)) return
  try {
    let text = menu.msg.text
    if (!source && menu.selectedText) text = menu.selectedText
    else if (!source && menu.msg.format === 'markdown') {
      const { markdownPlainText } = await import('../utils/markdown-message')
      text = markdownPlainText(text)
    }
    await navigator.clipboard.writeText(text)
  } catch {
    // 浏览器剪贴板不可用时静默失败；不影响撤回等核心流程。
  }
}

async function recallSelectedMessage(): Promise<void> {
  const msg = msgMenu.value?.msg
  if (msg) await recallMessage(msg)
}

async function recallMessage(msg: MessageView): Promise<void> {
  msgMenu.value = null
  if (!canRecallMessage(msg)) return
  await chatStore.recall(msg.id)
}

function forwardSelectedMessage(): void {
  const msg = msgMenu.value?.msg
  msgMenu.value = null
  if (!msg || !canForwardMessage(msg)) return
  forwardMsg.value = msg
}

function isImagePath(path: string): boolean {
  const lower = path.toLowerCase()
  return IMAGE_FILE_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

async function grantLocalFilePaths(paths: string[]): Promise<string[]> {
  const unique = Array.from(new Set(paths.filter((p) => p.length > 0)))
  if (unique.length === 0) return []
  return window.pantry.grantFilePaths(unique)
}

async function sendFiles(directory: boolean): Promise<void> {
  const recipient = chatStore.activeConv
  if (!canSendMedia.value || !recipient) return
  const paths = await window.pantry.pickFiles(directory, peerName.value)
  if (paths) await chatStore.sendFilePaths(paths, recipient)
}

async function sendImage(): Promise<void> {
  const recipient = chatStore.activeConv
  if (!canSendMedia.value || !recipient) return
  const paths = await window.pantry.pickImages(peerName.value)
  if (!paths) return
  for (const path of paths) await chatStore.sendImagePath(path, recipient)
}

interface ClipboardImagePayload {
  bytes: ArrayBuffer
  ext: string
}

function imageExtFromMime(type: string): string {
  if (type === 'image/jpeg') return '.jpg'
  if (type === 'image/webp') return '.webp'
  if (type === 'image/gif') return '.gif'
  return '.png'
}

async function readClipboardImageItem(data: DataTransfer): Promise<ClipboardImagePayload | null> {
  for (const item of Array.from(data.items)) {
    if (!item.type.startsWith('image/')) continue
    const file = item.getAsFile()
    if (!file) continue
    return { bytes: await file.arrayBuffer(), ext: imageExtFromMime(item.type) }
  }
  return null
}

function parseTableRows(text: string): string[][] {
  return normalizeClipboardText(text)
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => line.split('\t'))
}

async function renderTableTextImageBytes(text: string): Promise<ArrayBuffer | null> {
  const rows = parseTableRows(text)
  if (rows.length === 0) return null
  const colCount = Math.max(...rows.map((row) => row.length))
  if (colCount === 0) return null

  const measureCanvas = document.createElement('canvas')
  const measureCtx = measureCanvas.getContext('2d')
  if (!measureCtx) return null
  measureCtx.font =
    '14px -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif'
  const widths = Array.from({ length: colCount }, (_, col) => {
    const measured = rows.reduce((max, row) => {
      const text = row[col] ?? ''
      return Math.max(max, Math.ceil(measureCtx.measureText(text).width))
    }, 0)
    return Math.max(
      TABLE_RENDER_MIN_COL_WIDTH,
      Math.min(TABLE_RENDER_MAX_COL_WIDTH, measured + TABLE_RENDER_PAD_X * 2)
    )
  })
  const width = widths.reduce((sum, value) => sum + value, 0) + 1
  const height = rows.length * TABLE_RENDER_ROW_HEIGHT + 1
  if (width <= 1 || height <= 1 || width > 12000 || height > 12000) return null

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = '#E5E9F0'
  ctx.lineWidth = 1
  ctx.font = measureCtx.font
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#293241'

  let y = 0
  for (const row of rows) {
    let x = 0
    for (let col = 0; col < colCount; col++) {
      const cellWidth = widths[col]
      ctx.strokeRect(x + 0.5, y + 0.5, cellWidth, TABLE_RENDER_ROW_HEIGHT)
      const text = row[col] ?? ''
      ctx.save()
      ctx.beginPath()
      ctx.rect(x + TABLE_RENDER_PAD_X, y + 1, cellWidth - TABLE_RENDER_PAD_X * 2, TABLE_RENDER_ROW_HEIGHT - 2)
      ctx.clip()
      ctx.fillText(text, x + TABLE_RENDER_PAD_X, y + TABLE_RENDER_ROW_HEIGHT / 2 + 0.5)
      ctx.restore()
      x += cellWidth
    }
    y += TABLE_RENDER_ROW_HEIGHT
  }

  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(null)
        return
      }
      blob.arrayBuffer().then(resolve, () => resolve(null))
    }, 'image/png')
  })
}

function clearTablePasteHint(): void {
  tablePasteHint.value = null
  tablePastePayload = null
  if (tablePasteHintTimer) {
    clearTimeout(tablePasteHintTimer)
    tablePasteHintTimer = null
  }
}

/**
 * 表格粘贴只插入原文并给出「发送为图片」入口（决议 #270）。
 * 旧行为是命中即直接发图片：没有预览也没有逃生口，一次误判等于误发消息（Issue #19）。
 */
async function prepareTablePaste(data: DataTransfer, meta: ClipboardTableText): Promise<void> {
  const plainText = normalizeClipboardText(data.getData('text/plain'))
  const rawText = plainText.includes('\t') ? plainText : meta.tableText
  // DataTransfer 出了本次事件即失效，剪贴板现成图片项必须此刻取走
  const imageItem = await readClipboardImageItem(data)
  const start = insertTextAtCursor(rawText)
  tablePastePayload = {
    rawText,
    meta,
    imageBytes: imageItem?.bytes ?? null,
    imageExt: imageItem?.ext ?? '.png'
  }
  tablePasteHint.value = { start, text: rawText, draft: draft.value, oversize: overLimit.value }
  if (tablePasteHintTimer) clearTimeout(tablePasteHintTimer)
  // 超限时长期保留转图片入口，也可在发送时选择转文本文件。
  tablePasteHintTimer = overLimit.value
    ? null
    : setTimeout(() => {
        tablePasteHintTimer = null
        clearTablePasteHint()
      }, TABLE_PASTE_HINT_MS)
}

async function sendTablePasteImage(): Promise<void> {
  const hint = tablePasteHint.value
  const payload = tablePastePayload
  if (!hint || !payload || !canSendMedia.value) return
  const bytes = payload.imageBytes ?? (await renderTableTextImageBytes(payload.rawText))
  if (!bytes) {
    // 渲染失败就只收起提示条，文本仍留在草稿里，不丢内容
    clearTablePasteHint()
    return
  }
  draft.value = draftWithoutTablePaste(hint)
  clearTablePasteHint()
  void nextTick(focusInput)
  await chatStore.sendImageBytes(tr('粘贴表格{0}', { 0: payload.imageExt }), bytes, payload.meta)
}

/** Ctrl+V 只加入本地附件草稿；普通文本与表格保留原有优先级。 */
async function onPaste(event: ClipboardEvent): Promise<void> {
  learning.reset()
  if (!canSend.value) return
  const data = event.clipboardData
  // 任何 await 前同步标记，避免原生剪贴板兜底重复入队（#207）。
  markClipboardPasteHandled()
  if (data) {
    const files = Array.from(data.files)
    const localFiles = files.filter(file => (file as File & { path?: string }).path)
    if (localFiles.length) {
      event.preventDefault()
      for (const file of files) {
        const path = (file as File & { path?: string }).path || ''
        if (path || file.type.startsWith('image/')) attachments.add(file, file.name, path)
      }
      return
    }
    const tableText = readClipboardTableText(data)
    if (tableText) {
      event.preventDefault()
      await prepareTablePaste(data, tableText)
      return
    }
    // 富文本中的附带位图不替代正文（已有 emoji/表格粘贴约定）。
    if (hasClipboardText(data)) return
    const images = files.filter(file => file.type.startsWith('image/'))
    if (images.length) {
      event.preventDefault()
      for (const file of images) attachments.add(file, file.name || tr('粘贴图片{0}', { 0: imageExtFromMime(file.type) }))
      return
    }
  }
  await sendClipboardImageFallback(event)
}

async function sendDropped(paths: string[]): Promise<void> {
  const recipient = chatStore.activeConv
  if (!recipient) return
  const granted = await grantLocalFilePaths(paths)
  if (granted.length === 0) return
  // 单张图片拖入 → 按图片消息发；其余按文件
  if (granted.length === 1 && isImagePath(granted[0])) {
    await chatStore.sendImagePath(granted[0], recipient)
  } else {
    await chatStore.sendFilePaths(granted, recipient)
  }
}
</script>

<template>
  <div
    class="chat"
    @mouseup="textActions?.onMouseUp($event)" @keyup="textActions?.onKeyUp($event)" @contextmenu="textActions?.onContextMenu($event)"
    @click="msgMenu = null"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop.capture="learning.reset"
    @drop="onDrop"
  >
    <ScreenRequestDialog v-if="screenConfirmation" :name="screenConfirmation.name" :ip="screenConfirmation.ip"
      :busy="screenRequestBusy" @close="screenConfirmation = null" @confirm="sendScreenRequest(screenConfirmation.nodeId)" />
    <ForwardDialog v-if="forwardMsg" :msg="forwardMsg" @close="forwardMsg = null" />
    <FormattedEditor v-if="formattedOpen" v-model="formattedDraft" :busy="formattedBusy" :sending="formattedBusy && !checking"
      :recipient="peerName" :group="isGroup" :can-send="canSend"
      :error="formattedError" @send="sendFormatted" @close="closeFormatted" />
    <TextMessageDialog v-if="textNotice" :mode="textNotice" :name="peerName" :group="isGroup"
      :disabled-reason="mediaDisabledReason" :with-attachments="!formattedOpen && pendingAttachments.length > 0"
      :with-reference="!formattedOpen && (!!replyToId || mentionIds.length > 0)"
      @close="answer()" @confirm="answer(true)" />
    <TextMessageDialog v-if="sourceMessage" mode="source" :name="peerName" :group="isGroup"
      :source="sourceMessage.text" @close="sourceMessage = null" />
    <div v-if="dragging" class="drop-mask">{{ tr('松手发送给 {0}', { 0: peerName }) }}</div>
    <header class="head" data-window-drag>
      <div v-if="!isGroup && peer" ref="peerProfileScope" class="peer-profile-scope" data-window-drag>
        <button
          class="title-button"
          :class="{ active: showPeerProfile }"
          type="button"
          :title="[peerName, subtitle?.full].filter(Boolean).join(' · ')"
          :aria-expanded="showPeerProfile"
          :aria-label="[tr('查看对方资料'), peerName, subtitle?.full].filter(Boolean).join(' · ')"
          @click.stop="togglePeerProfile"
        >
          <AvatarMark
            class="head-avatar"
            :avatar="peer.avatar"
            :avatar-hash="peer.avatarHash"
            :name="peerName"
            :presence="peerOnline ? 'online' : 'offline'"
          />
          <span class="title-text">
            <span class="title pane-title truncate">{{ peerName }}</span>
            <span v-if="subtitle?.text" class="subtitle">{{ subtitle.text }}</span>
          </span>
        </button>
        <section
          v-if="showPeerProfile"
          class="peer-profile-popover"
          role="dialog"
          :aria-label="tr('对方详细信息')"
          @click.stop
          @keydown.esc.stop="closePeerProfile"
        >
          <header class="peer-profile-head">
            <AvatarMark
              class="profile-avatar"
              :avatar="peer.avatar"
              :avatar-hash="peer.avatarHash"
              :name="peer.remark || peer.nick"
              :offline="!peer.online"
            />
            <span class="profile-title">
              <strong>{{ peer.remark || peer.nick }}</strong>
              <small v-if="peer.remark">{{ tr('昵称：{0}', { 0: peer.nick }) }}</small>
              <span class="profile-status" :class="{ on: peer.online }">
                <PresenceDot :online="peer.online" decorative />
                {{ peer.online ? tr('在线') : tr('离线') }}
              </span>
            </span>
          </header>
          <div class="profile-rows">
            <div class="profile-row"><span>{{ tr('组织') }}</span><strong>{{ peerOrgPath(peer) }}</strong></div>
            <div class="profile-row"><span>IP</span><strong>{{ peer.ip || tr('未知') }}</strong></div>
            <div v-if="peer.mac" class="profile-row"><span>MAC</span><strong>{{ peer.mac }}</strong></div>
            <div class="profile-row"><span>{{ tr('主机') }}</span><strong>{{ peer.host || tr('未知') }}</strong></div>
            <div class="profile-row">
              <span>{{ tr('平台') }}</span><strong>{{ peerPlatformLabel(peer.platform) }}</strong>
            </div>
            <div class="profile-row">
              <span>{{ tr('最近') }}</span><strong>{{ peerLastSeenLabel(peer) }}</strong>
            </div>
          </div>
          <label class="profile-remark">
            <span>{{ tr('备注') }}</span>
            <input
              v-model="peerProfileRemark"
              maxlength="32"
              :placeholder="tr('仅自己可见')"
              @keydown.enter="savePeerProfileRemark"
            />
          </label>
          <div class="profile-actions">
            <span class="profile-save-state">{{ peerProfileSaved ? tr('已保存') : '' }}</span>
            <button
              type="button"
              class="profile-save"
              :disabled="peerProfileSaving"
              @click="savePeerProfileRemark"
            >
              {{ peerProfileSaving ? tr('保存中') : tr('保存备注') }}
            </button>
          </div>
        </section>
      </div>
      <template v-else>
        <GroupAvatar
          class="group-head-avatar"
          :avatar-hash="group?.avatarHash"
          :icon-size="26"
        />
        <span class="title-text" :title="peerName" data-window-drag>
          <span class="title pane-title truncate">{{ peerName }}</span>
          <span v-if="isGroup" class="subtitle">{{ tr('{0} 位成员', { 0: group?.members.length ?? 0 }) }}</span>
        </span>
      </template>
      <slot v-if="chatStore.viewingHistory || (historyOpen && chatStore.openScrollMode === 'target')" name="history-status" />
      <div class="head-actions">
        <button ref="findButton" type="button" class="icon-control head-btn find-button"
          :aria-label="tr('查找聊天记录')" :aria-expanded="historyOpen"
          :title="tr('查找聊天记录') + (isMac ? ' (⌘F)' : ' (Ctrl+F)')" @click="emit('find')">
          <PantryIcon name="search" size="action" />
        </button>
        <ChatHeaderMenu :key="chatStore.activeConvId ?? ''" v-slot="{ close }">
          <button v-if="isGroup" type="button" :aria-expanded="showMembers" @click="close(); showMembers = !showMembers">
            <PantryIcon name="users" />{{ tr('成员') }}
          </button>
          <template v-else>
            <button v-if="peer" type="button" @click="close(); openPeerProfile()">
              <PantryIcon name="info" />{{ tr('查看对方资料') }}
            </button>
            <button v-if="peer?.caps.includes(CAPS.remoteView)" type="button"
              :disabled="!!screenDisabledReason" :title="screenDisabledReason || tr('查看屏幕')" :aria-label="tr('查看屏幕')"
              :aria-description="screenDisabledReason || undefined" @click="close(); requestScreen()">
              <PantryIcon name="screen" />{{ tr('查看屏幕') }}
            </button>
            <button type="button" :aria-expanded="showCabinet" :aria-label="tr('文件柜')"
              :aria-description="cabinetDisabledReason || undefined" :title="cabinetTitle"
              :aria-disabled="!!cabinetDisabledReason" @click="toggleCabinet(close)">
              <PantryIcon name="cabinet" />{{ tr('文件柜') }}
            </button>
          </template>
          <template v-if="assistantEnabled && chatStore.activeConvId">
            <button type="button" :disabled="!assistantEl || assistantBlocked" @click="close(); assistantEl?.recap()">
              <PantryIcon name="list" />{{ assistant.unread[chatStore.activeConvId] ? tr('回顾未读') : tr('最近消息') }}
            </button>
            <button type="button" :disabled="!assistantEl || assistantBlocked || !canSend || !draft.trim()"
              @click="close(); assistantEl?.rewrite()">
              <PantryIcon name="edit" />{{ tr('整理一下') }}
            </button>
            <button type="button" @click="close(); emit('askAssistant', chatStore.activeConvId)">
              <PantryIcon name="chat" />{{ tr('问助手') }}
            </button>
          </template>
        </ChatHeaderMenu>
      </div>
    </header>

    <p v-if="screenFeedback" class="screen-status" role="status">{{ screenFeedback }}</p>

    <!-- 对方的文件柜（决议 #273）：与群信息面板同一形态，覆盖右侧一整列 -->
    <FileCabinetPanel
      v-if="!isGroup && showCabinet && peer"
      :peer-id="peer.nodeId"
      :peer-name="peerName"
      @close="showCabinet = false"
    />

    <!-- 群信息面板（决议 #67）：绝对定位覆盖右侧一整列，不挤压消息 -->
    <GroupPanel
      v-if="isGroup && showMembers && group"
      :group="group"
      :self-id="chatStore.selfId"
      @chat="emit('chat', $event)"
      @close="showMembers = false"
    />

    <div class="body-wrap">
      <div ref="scrollArea" class="msgs" tabindex="-1" role="log" aria-live="off" :aria-label="tr('聊天记录')" @scroll="onScroll">
      <div ref="msgsContent" class="msgs-content">
      <MessageTimeline>
      <MessageRow
        v-for="(msg, i) in displayedMessages"
        :key="msg.id"
        :msg="msg"
        :next-msg="displayedMessages[i + 1]"
        :prev-ts="i === 0 ? null : displayedMessages[i - 1].ts"
        :is-group-conv="isGroup"
        :highlighted="msg.id === chatStore.highlightId"
        :can-send-pk="msg.kind === 'pk' && canSendPk"
        :pk-disabled-reason="msg.kind === 'pk' ? pkDisabledReason : ''"
        :recall-visible="isRecallableKind(msg)"
        :recall-disabled-reason="mediaRecallDisabledReason(msg)"
        @contextmenu="openMessageMenu"
        @forward="forwardMsg = $event"
        @recall="recallMessage"
        @chat="emit('chat', $event)"
        @reply-to="jumpToQuote"
        @participate-pk="sendPk"
        @resend="chatStore.resend"
      />
      </MessageTimeline>
      </div>
      </div>
      <div v-if="loadingEarlier" class="loading-earlier" role="status">{{ tr('加载更早的消息…') }}</div>
    </div>
    <ChatNavigation :show-latest="showLatest" :show-back="!!chatStore.scrollTarget?.origin"
      :unread="showLatest ? chatStore.activeConv?.unread ?? 0 : 0" :muted="showLatest && chatStore.activeConv?.muted" :notice="notice"
      @latest="jumpToLatest" @back="jumpToQuote()" />

    <div
      v-if="msgMenu"
      class="msg-menu"
      :style="{ '--menu-x': `${msgMenu.x}px`, '--menu-y': `${msgMenu.y}px` }"
      @click.stop
    >
      <template v-if="canCopyMessage(msgMenu.msg) && msgMenu.msg.format === 'markdown'">
        <button @click="copySelectedMessage()">{{ msgMenu.selectedText ? tr('复制') : tr('复制内容') }}</button>
        <button @click="copySelectedMessage(true)">{{ tr('复制原文') }}</button>
        <button @click="sourceMessage = msgMenu.msg; msgMenu = null">{{ tr('查看原文') }}</button>
      </template>
      <button v-else-if="canCopyMessage(msgMenu.msg)" @click="copySelectedMessage()">{{ tr('复制') }}</button>
      <button v-if="canForwardMessage(msgMenu.msg)" @click="forwardSelectedMessage">{{ tr('转发') }}</button>
      <button v-if="canQuoteMessage(msgMenu.msg) && !msgMenu.msg.isMine" @click="quoteSelectedMessage">{{ tr('引用回复') }}</button>
      <button v-if="assistantEnabled && canQuoteMessage(msgMenu.msg) && !msgMenu.msg.isMine"
        :disabled="!assistantEl || assistantBlocked || !canSend || !!draft || (!!replyToId && replyToId !== msgMenu.msg.id)"
        @click="assistSelectedMessage">{{ tr('帮我回复') }}</button>
      <button
        v-if="isRecallableKind(msgMenu.msg)"
        class="danger recall-action"
        :disabled="recallButtonDisabled"
        @click="recallSelectedMessage"
      >
        <span>{{ tr('撤回') }}</span>
        <span class="recall-action-meta" :class="{ 'is-urgent': recallButtonUrgent }">
          {{ recallButtonMeta }}
        </span>
      </button>
      <button v-if="memoryAction" :key="memoryAction" type="button" class="memory-action"
        :disabled="memoryAction === 'loading'" :aria-busy="memoryAction === 'loading'"
        :title="memoryAction === 'forget' ? tr('仅从记忆中移除，保留聊天记录和待办') : memories?.error || undefined"
        @click="updateMemory">
        {{ memoryAction === 'remember' ? tr('记住这条') : memoryAction === 'forget' ? tr('忘记这条')
          : memoryAction === 'retry' ? tr('重试读取记忆') : tr('正在读取…') }}
      </button>
    </div>

    <footer class="input-area">
      <span v-if="isGroup && canSend && onlineGroupRecipientCount === 0" class="tool-hint">{{ tr('全员离线，文字上线后补发，附件暂不可发。') }}</span>
      <span v-else-if="isGroup && canSend && pendingAttachments.length && onlineGroupRecipientCount < mentionMembers.length" class="tool-hint">{{ tr('附件仅发送给在线成员。') }}</span>
      <span v-else-if="!isGroup && !peerOnline" class="tool-hint">{{ tr('对方离线，文字上线后送达，附件暂不可发。') }}</span>
      <div
        v-if="showMentionPicker"
        ref="mentionPickerEl"
        class="mention-picker"
        role="listbox"
        :aria-label="tr('选择要 @ 的成员')"
      >
        <div v-if="mentionCandidates.length === 0" class="mention-empty">{{ tr('没有匹配的成员') }}</div>
        <button
          v-for="(id, index) in mentionCandidates"
          :key="id"
          type="button"
          role="option"
          :aria-selected="index === mentionActiveIndex"
          :class="{ active: index === mentionActiveIndex }"
          @mouseenter="mentionActiveIndex = index"
          @mousedown.prevent="insertMention(id)"
        >
          {{ mentionLabel(id) }}
        </button>
      </div>
      <div v-if="tablePasteHint" class="table-paste-hint" role="status" aria-live="polite">
        <PantryIcon name="table" :size="16" />
        <span class="table-paste-hint-text">{{ tablePasteHintLabel }}</span>
        <button
          class="table-paste-hint-action"
          type="button"
          :disabled="!canSendMedia"
          @click="sendTablePasteImage"
        >{{ tr('发送为图片') }}</button>
        <button
          class="table-paste-hint-close"
          type="button"
          :aria-label="tr('忽略')"
          @click="clearTablePasteHint"
        >
          <PantryIcon name="x" :size="14" />
        </button>
      </div>
      <div v-if="replyToId" class="reply-preview">
        <span class="reply-preview-label">{{ tr('引用回复') }}</span>
        <span class="reply-preview-sender">{{ replyToMeta?.senderName ?? tr('原消息不可用') }}</span>
        <span class="reply-preview-text">{{ replyToMeta?.text ?? '' }}</span>
        <button
          class="reply-preview-close"
          type="button"
          :aria-label="tr('取消引用')"
          @click="replyToId = null"
        >
          <PantryIcon name="x" :size="12" />
        </button>
      </div>
      <button v-if="!formattedOpen && formattedDraft.trim()" type="button" class="tool-hint resume-format"
        :disabled="!canSend || checking || attachmentsSending || formattedBusy" @click="openFormatted">
        <PantryIcon name="edit" :size="14" />{{ tr('继续编辑格式化草稿') }}
      </button>
      <span v-if="sizeHint" class="counter" :class="{ over: overLimit }">{{ sizeHint }}</span>
      <ChatComposer :key="chatStore.activeConvId ?? ''" :draft="draft" :composing="inputComposing"
        :disabled="sendDisabled" :attachments="attachments" @cancel-attachments="cancelAttachments"
        :hint="canSend && !attachments.selecting.value ? sendKeyHint : undefined"
        @send="send" @tools="toggleEmoji(false); closeMentionPicker()">
        <template #assistant="{ toolsOpen }">
          <ChatAssistant v-if="assistantEnabled && chatStore.activeConvId && !historyOpen" ref="assistantEl"
            :conv-id="chatStore.activeConvId" :draft="draft" :version="draftVersion" :quote="replyToId" :can-send="canSend"
            :pause-follow-up="temporaryStorage || !!pendingAttachments.length"
            :hidden="toolsOpen || assistantBlocked || !!msgMenu" :at-tail="!!visibleTail && !showLatest"
            :read-draft="readAssistantDraft" :write-draft="writeAssistantDraft"
            :area="scrollArea" :content="msgsContent" @ask="emit('askAssistant', chatStore.activeConvId)" />
        </template>
        <template #tools>
          <button type="button" :title="mediaDisabledReason" :disabled="!canSendMedia" @click="sendImage">
            <PantryIcon name="image" />{{ tr('发送图片') }}
          </button>
          <button type="button" :title="mediaDisabledReason" :disabled="!canSendMedia" @click="sendFiles(false)">
            <PantryIcon name="file" />{{ tr('发送文件') }}
          </button>
          <button type="button" :title="mediaDisabledReason" :disabled="!canSendMedia" @click="sendFiles(true)">
            <PantryIcon name="folder" />{{ tr('发送文件夹') }}
          </button>
          <ChatCaptureButton :conv-id="chatStore.activeConvId" :settings="settings" />
          <button type="button" :disabled="!canSend || checking || attachmentsSending || formattedBusy"
            @click="openFormatted">
            <PantryIcon name="edit" />{{ tr('格式化消息') }}
          </button>
          <button type="button" :title="canSendPk ? undefined : pkDisabledReason" :disabled="!canSendPk" @click="sendPk('rps')">
            <PantryIcon name="pk-rps" />{{ tr('猜拳') }}
          </button>
          <button type="button" :title="canSendPk ? undefined : pkDisabledReason" :disabled="!canSendPk" @click="sendPk('dice')">
            <PantryIcon name="pk-dice" />{{ tr('骰子') }}
          </button>
          <ChatNudgeButton v-if="!isGroup" :online="peerOnline" :send="chatStore.sendNudge" />
          <p v-if="isGroup && canSendMedia && onlineGroupRecipientCount < mentionMembers.length" class="tool-hint">
            {{ tr('附件仅发送给在线成员。') }}
          </p>
        </template>
        <template #emoji>
          <EmojiPicker :open="showEmoji" :disabled="!canSend" :sticker-enabled="canSendMedia" :composing="inputComposing"
            @update:open="toggleEmoji" @select="insertEmoji" @sticker="sendStickerById" />
        </template>
        <div
          v-if="draftUsesEmojiMirror"
          class="input-mirror"
          aria-hidden="true"
        >
          <div
            class="input-mirror-content"
            :style="{ transform: `translateY(-${inputScrollTop}px)` }"
          >
            <template v-for="(part, index) in draftMirrorParts" :key="index">
              <span
                v-if="part.emoji && part.width > 0 && part.src"
                class="mirror-emoji"
                :style="{ width: `${part.width}px` }"
              >
                <img :src="part.src" alt="" aria-hidden="true" draggable="false" />
              </span>
              <span v-else>{{ part.text }}</span>
            </template>
            <span v-if="draft.endsWith('\n')">&nbsp;</span>
          </div>
        </div>
        <Win7ChatEditor
          v-if="props.win7ImeCompat"
          ref="win7EditorEl"
          :model-value="draft"
          :disabled="!canSend"
          :placeholder="inputPlaceholder"
          :title="tr('可粘贴截图或文件')"
          :aria-label="tr('输入消息')"
          :aria-describedby="canSend && !attachments.selecting.value ? 'composer-send-hint' : undefined"
          @update:model-value="onWin7EditorValue"
          @beforeinput="learning.before"
          @input="learning.input"
          @compositionend.capture="learning.end"
          @blur="rememberWin7Selection"
          @keydown="onKeydown"
          @keyup="syncMentionQuery"
          @mouseup="syncMentionQuery"
          @paste="onPaste"
          @scroll="syncInputMirrorScroll"
          @compositionstart="onInputCompositionStart"
          @compositionend="onInputCompositionEnd"
        />
        <textarea
          v-else
          ref="inputEl"
          v-model="draft"
          @beforeinput="learning.before"
          @input="learning.input"
          @compositionend.capture="learning.end"
          class="input"
          :disabled="!canSend"
          :placeholder="inputPlaceholder"
          :title="tr('可粘贴截图或文件')"
          :aria-label="tr('输入消息')"
          :aria-describedby="canSend && !attachments.selecting.value ? 'composer-send-hint' : undefined"
          @keydown="onKeydown"
          @keyup="syncMentionQuery"
          @mouseup="syncMentionQuery"
          @paste="onPaste"
          @scroll="syncInputMirrorScroll"
          @compositionstart="onInputCompositionStart"
          @compositionend="onInputCompositionEnd"
        ></textarea>
      </ChatComposer>
    </footer>
    <ChatTextActions ref="textActions" :key="chatStore.activeConvId ?? ''" />
  </div>
</template>

<style scoped src="../styles/chat-surface.css"></style>
<style scoped>
.screen-status { padding: 8px 16px; color: var(--text-2); background: var(--bg-list); font-size: var(--font-sm); border-bottom: 1px solid var(--line); }
.mention-picker {
  position: absolute;
  left: 12px;
  bottom: min(calc(100% + 6px), 100vh - 270px);
  width: 220px;
  max-height: 180px;
  overflow-y: auto;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--shadow-float);
  padding: 5px;
  z-index: 4;
}
.mention-picker button {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--text-1);
  text-align: left;
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}
.mention-picker button:is(:hover, .active) {
  background: var(--surface-hover);
}
.mention-empty {
  padding: 7px 10px;
  color: var(--text-3);
  font-size: 12px;
}
/* 表格粘贴提示条（决议 #270）：粘贴只插入文本，这条给出"改发图片"的入口，可随时忽略 */
.table-paste-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  margin: 0 0 6px;
  padding: 0 6px 0 10px;
  background: var(--bg-list);
  border: 1px solid var(--line);
  border-radius: 8px;
  color: var(--text-2);
  animation: table-paste-hint-in 120ms ease-out;
}
.table-paste-hint-text {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.table-paste-hint-action {
  border: none;
  background: transparent;
  color: var(--primary);
  font-size: 12px;
  padding: 3px 8px;
  border-radius: 6px;
  cursor: pointer;
}
.table-paste-hint-action:hover:not(:disabled) {
  background: var(--primary-weak);
}
.table-paste-hint-action:disabled {
  color: var(--text-3);
  cursor: default;
}
.table-paste-hint-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  background: transparent;
  color: var(--text-3);
  border-radius: 6px;
  cursor: pointer;
}
.table-paste-hint-close:hover {
  background: var(--surface-hover);
  color: var(--text-2);
}
@keyframes table-paste-hint-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .table-paste-hint {
    animation: none;
  }
}
.reply-preview {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  margin: 0 0 6px;
  padding: 0 6px 0 10px;
  background: var(--primary-weak);
  border: 1px solid rgba(var(--primary-rgb), 0.22);
  border-radius: 8px;
  color: var(--text-2);
  font-size: 12px;
  overflow: hidden;
}
.reply-preview-label {
  flex: 0 0 auto;
  color: var(--primary);
  font-weight: 600;
  font-size: 11px;
  white-space: nowrap;
}
.reply-preview-sender {
  flex: 0 0 auto;
  color: var(--primary);
  font-weight: 600;
  white-space: nowrap;
}
.reply-preview-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-2);
}
.reply-preview-close {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  border: none;
  background: transparent;
  color: var(--text-3);
  border-radius: 4px;
  display: grid;
  place-items: center;
  cursor: pointer;
  margin-left: 2px;
}
.reply-preview-close:hover {
  background: var(--line);
  color: var(--text-1);
}
.title-button .title {
  transition: color 150ms ease;
}
.peer-profile-scope {
  position: relative;
  min-width: 0;
  flex: 1;
}
.title-button {
  min-width: 0;
  max-width: 100%;
  border: none;
  background: transparent;
  color: inherit;
  border-radius: var(--radius-panel);
  padding: 0;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 12px;
  text-align: left;
  cursor: pointer;
}
.group-head-avatar {
  width: var(--avatar-heading);
  height: var(--avatar-heading);
  flex: 0 0 var(--avatar-heading);
}
.title-button:hover .title,
.title-button.active .title {
  color: var(--primary);
}
.title-button:focus-visible {
  outline: 1px solid var(--primary);
  outline-offset: 2px;
}
/* 顶部在线状态融入副标题（决议 #81）：在线茶绿、离线灰，不再用孤立的「● 在线」标签 */
.peer-profile-popover {
  position: absolute;
  left: 0;
  top: calc(100% + 9px);
  width: 360px;
  max-width: 100cqw;
  z-index: 22;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--material-strong);
  box-shadow: var(--shadow-float);

}
.peer-profile-popover::before {
  content: '';
  position: absolute;
  left: 26px;
  top: -6px;
  width: 10px;
  height: 10px;
  background: var(--material-strong);
  border-left: 1px solid var(--line);
  border-top: 1px solid var(--line);
  transform: rotate(45deg);
}
.peer-profile-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}
.profile-avatar {
  width: 46px;
  height: 46px;
  display: grid;
  place-items: center;
  color: #fff;
  font-size: 20px;
  flex: 0 0 46px;
}
.profile-title {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.profile-title strong {
  min-width: 0;
  color: var(--text-1);
  font-size: 15px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.profile-title small {
  color: var(--text-3);
  font-size: 12px;
}
/* 在线状态与联系人资料页统一：对称状态点 + 文案的小药丸，不再用「● 在线」文本字形（决议 #122） */
.profile-status {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 20px;
  margin-top: 3px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--bg-list);
  color: var(--text-3);
  font-size: 12px;
  line-height: 1;
}
.profile-status.on {
  color: var(--online);
  background: var(--online-weak);
  border-color: transparent;
}
.profile-rows {
  padding: 10px 0 8px;
}
.profile-row {
  min-height: 26px;
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  font-size: 12px;
}
.profile-row span {
  color: var(--text-3);
}
.profile-row strong {
  min-width: 0;
  color: var(--text-1);
  font-weight: 400;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.profile-remark {
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  color: var(--text-3);
  font-size: 12px;
}
.profile-remark input {
  min-width: 0;
  height: 32px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--material-panel);
  color: var(--text-1);
  font: inherit;
  font-size: 13px;
  padding: 0 9px;
  outline: none;
  user-select: text;
}
.profile-remark input:focus {
  border-color: rgba(var(--primary-rgb), 0.55);
  background: var(--bg-window);
}
.profile-actions {
  min-height: 34px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 10px;
}
.profile-save-state {
  color: var(--online);
  font-size: 12px;
}
.profile-save {
  min-width: 76px;
  height: 30px;
  border: none;
  border-radius: 8px;
  background: var(--primary);
  color: var(--on-primary);
  font-size: 12px;
  cursor: pointer;
  transition: transform 90ms ease-out, filter 150ms ease;
}
.profile-save:active:not(:disabled) {
  transform: scale(0.97);
}
.profile-save:disabled {
  opacity: 0.55;
  cursor: default;
}
.loading-earlier {
  position: absolute;
  top: 0;
  left: 50%;
  transform: translateX(-50%);
  padding: 4px 10px;
  background: var(--material-strong);
  border-radius: var(--radius-pill);
  pointer-events: none;
  font-size: 11px;
  color: var(--text-3);
  margin: 10px 0 6px;
}
.msg-menu {
  position: fixed;
  left: var(--menu-x);
  top: var(--menu-y);
  width: max-content;
  min-width: 128px;
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  overscroll-behavior: contain;
  /* 语言切换、异步状态及滚动条会改变实测尺寸，留出与首次定位相同的窗口边距。 */
  transform: translate(min(0px, 100vw - var(--menu-x) - 100% - 8px), min(0px, 100vh - var(--menu-y) - 100% - 8px));
  box-sizing: border-box;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--shadow-float);
  padding: 5px;

  z-index: 20;
}
.msg-menu button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  width: 100%;
  min-height: 32px;
  border: none;
  background: transparent;
  color: var(--text-1);
  text-align: left;
  font-size: 13px;
  line-height: 1.25;
  white-space: nowrap;
  padding: 6px 12px;
  border-radius: 7px;
  cursor: pointer;
  transition: transform 120ms cubic-bezier(0.23, 1, 0.32, 1);
}
.msg-menu button:hover {
  background: var(--surface-hover);
}
.msg-menu button.danger {
  color: var(--danger);
}
.msg-menu button:active:not(:disabled) {
  transform: scale(0.98);
}
.recall-action-meta {
  min-width: 38px;
  color: var(--text-3);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
  text-align: right;
}
.recall-action-meta.is-urgent {
  color: var(--danger);
}
.msg-menu button:disabled {
  color: var(--text-3);
  cursor: default;
}
.msg-menu button:disabled:hover {
  background: transparent;
}
.input-mirror + .input,
.input-mirror {
  /* 仅在镜像存在时给内置 emoji 留出空白槽。超长草稿退回系统字体时不能再使用空白字形。 */
  font-family:
    'PantryEmojiBlank',
    'PingFang SC',
    'Microsoft YaHei',
    'Noto Sans CJK SC',
    sans-serif;
}
.input-mirror {
  /* Text and its selection are painted by the textarea. Only the emoji artwork overlays it. */
  position: absolute;
  z-index: 1;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.input-mirror-content > span:not(.mirror-emoji) { visibility: hidden; }
.input-mirror-content {
  min-height: 100%;
  will-change: transform;
}
/* emoji 占位槽：宽度由脚本按 textarea 字体逐字符测量，保证与底层文本逐一对齐；
   高度压在 1em 内不撑行高，图形绝对定位居中、允许少量视觉溢出 */
.mirror-emoji {
  position: relative;
  display: inline-block;
  height: 1em;
  vertical-align: -0.125em;
}
.mirror-emoji img {
  position: absolute;
  left: 50%;
  top: 50%;
  /* PantryEmojiBlank 生效时字符槽恒为 1.3em，图标恰好满槽（决议 #56）；
     字体加载失败时槽宽回落到系统字符宽，min() 让图标随槽缩小、对齐优先 */
  width: min(1.3em, 100%);
  height: auto;
  transform: translate(-50%, -52%);
  pointer-events: none;
}
.counter {
  font-size: var(--font-xs);
  font-variant-numeric: tabular-nums;
  color: var(--text-3);
  margin-right: auto;
}
.counter.over {
  color: var(--danger);
}
@media (prefers-reduced-motion: reduce) {
  .title-button .title,
  .profile-save {
    transition: none;
  }
  .profile-save:active:not(:disabled),
  .msg-menu button:active:not(:disabled) {
    transform: none;
  }
}

</style>
