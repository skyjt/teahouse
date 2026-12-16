<script setup lang="ts">
import { continuesNwtText, createNwtBubbles } from '../utils/nwt-bubbles'
import { useNwtHistory } from '../utils/use-nwt-history'
import ChatTextActions from './ChatTextActions.vue'
import type { SettingsView } from '../../../shared/ipc'
import ChatCaptureButton from './ChatCaptureButton.vue'
import ChatNudgeButton from './ChatNudgeButton.vue'
import NwtMark from './NwtMark.vue'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  NWT_MAX_INLINE_IMAGE_BYTES,
  canRequestNwtDirectFile,
  isNwtGroup,
  isKnownNwtPeer,
  nwtAvatarUrl,
  nwtCaptureId,
  nwtKey,
  nwtNoticeText,
  type NwtMessage,
  type NwtContact,
  type NwtClipboardFile,
  type NwtView,
  type NwtResult
} from '../../../shared/nwt'
import { IMAGE_FILE_EXTENSIONS } from '../../../shared/media'
import { centerNwtHit, nwtHitBubbleId } from '../utils/nwt-search-position'
import { nwtDraftKey, useNwtStore } from '../stores/nwt'
import { tr } from '../utils/i18n'
import { nwtErrors } from '../utils/nwt-feedback'
import { isImeCompositionKey } from '../utils/ime'
import { isPlainEscape } from '../utils/escape'
import { shouldShowSeparator } from '../utils/message-row'
import { separatorTime } from '../utils/time'
import { chatSubtitle } from '../utils/contact-identity'
import { useDirectoryStore } from '../stores/directory'
import ChatHeaderMenu from './ChatHeaderMenu.vue'
import { usePendingAttachments, type PendingAttachment } from '../utils/pending-attachments'
import { useChatFileDrop } from '../utils/chat-file-drop'
import ChatComposer from './ChatComposer.vue'
import { chatEnterAction, chatEnterHint } from '../utils/chat-enter'
import { chatScrollState, useChatViewport } from '../utils/chat-viewport'
import CompatEmoji from './CompatEmoji.vue'
import EmojiPicker from './EmojiPicker.vue'
import { sourceToPngBlob } from '../utils/clipboard'
import MessageTimeline from './MessageTimeline.vue'
import NwtInlineImage from './NwtInlineImage.vue'
import { nwtEmojiSections, nwtFace } from '../utils/nwt-emoji'
import GroupAvatar from './GroupAvatar.vue'
import AvatarMark from './AvatarMark.vue'
import PantryIcon from './PantryIcon.vue'
import ChatNavigation from './ChatNavigation.vue'
import NwtFileCard from './NwtFileCard.vue'
import MessageReceipt from './MessageReceipt.vue'

const PendingAttachments = defineAsyncComponent(() => import('./PendingAttachments.vue'))
const NwtGroupMembers = defineAsyncComponent(() => import('./NwtGroupMembers.vue'))
const showRoster = ref(false)
const textActions = ref<InstanceType<typeof ChatTextActions> | null>(null)
const props = defineProps<{ peer: NwtContact; view: NwtView; settings: SettingsView | null; historyOpen: boolean }>()
const api = window.pantry
const emit = defineEmits<{
  read: [ip: string]
  chat: [uid: string, source?: {id: string; name: string}]
  find: []
  closeFind: [keepFocus?: boolean]
}>()
const store = useNwtStore()
const conversationKey = nwtKey(props.peer)
const conversation = computed(() => store.recent.find(row => row.id === 'compat:' + conversationKey))
const draftKey = nwtDraftKey(props.view.mode, conversationKey)
const draft = ref('')
const composing = ref(false)
const notice = ref('')
const showFaces = ref(false)
const busy = ref(false)
const log = ref<HTMLElement | null>(null)
const msgsContent = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLTextAreaElement | null>(null)
const findButton = ref<HTMLButtonElement | null>(null)
defineExpose({ focusInput: () => inputEl.value?.focus(), focusFind: () => findButton.value?.focus(), locate, jumpToLatest })
const loadedImageReads = new Set<string>()
const attachments = usePendingAttachments()
const { items: pendingAttachments, busy: attachmentsSending, failed: attachmentsFailed } = attachments
// 编辑器按协议和联系人重建，先保存草稿，再释放预览并使待处理的异步操作失效。
const saveDraft = store.drafts.bind(draftKey, { draft, attachments })
onBeforeUnmount(() => {
  saveDraft()
  pasteEpoch++
  attachments.clear()
})
const scrollState = ref<ReturnType<typeof chatScrollState>>('bottom')
let pasteEpoch = 0
let hitPosition: ReturnType<typeof centerNwtHit> | undefined

function nearBottom(): boolean {
  return !log.value || chatScrollState(log.value) === 'bottom'
}
function onScroll(): void {
  if (!log.value) return
  if (hitPosition?.moved()) hitPosition = undefined
  scrollState.value = chatScrollState(log.value)
  if (following()) read()
}
async function onImageLoaded(readId?: string): Promise<void> {
  if (locatedId.value) {
    hitPosition?.align()
    return
  }
  if (readId) { loadedImageReads.add(readId); read() }
  if (!following()) return
  await nextTick()
  if (log.value && following()) log.value.scrollTop = log.value.scrollHeight
}
const key = computed(() => nwtKey(props.peer))
const group = computed(() => isNwtGroup(props.peer) ? props.peer : undefined)
const direct = computed(() => isNwtGroup(props.peer) ? undefined : props.peer)
const peers = computed(() => props.view.peers)
const selfUid = computed(() => props.view.selfUid)
const mode = computed(() => props.view.mode)
const running = computed(() => props.view.running)
const memberPhotos = computed(() => new Map(peers.value.filter(p => p.uid && p.avatarDigest)
  .map(p => [p.uid, nwtAvatarUrl(p)] as const)))
const waitingForMember = computed(() => group.value?.pendingInvitations !== undefined && group.value.members.length < 2)
const {
  messages, before, loading, loadOlder, caughtUp, locatedId, locate: loadContext, leaveContext, latest,
  canRetryLatest, retryLatest
} = useNwtHistory(() => props.view, () => key.value, nearBottom)
const following = () => !locatedId.value && scrollState.value === 'bottom'
const showLatest = computed(() => !!locatedId.value || canRetryLatest.value || scrollState.value === 'far' ||
  (scrollState.value !== 'bottom' && !!conversation.value?.unread))
useChatViewport(log, msgsContent, following, onScroll)
const splitMessage = createNwtBubbles(isNwtGroup(props.peer))
const bubbles = computed(() => messages.value.flatMap(splitMessage))
const continues = computed(() => bubbles.value.map((m, i, list) => continuesNwtText(m, list[i + 1])))
const knownDirect = computed(() => props.view.mode === 'native' && isKnownNwtPeer(direct.value))
const pendingPresence = computed(() => direct.value?.profilePending ? tr('等待资料')
  : direct.value?.presencePending || props.view.starting && knownDirect.value ? tr('待确认') : undefined)
const directory = useDirectoryStore()
const subtitle = computed(() => direct.value &&
  chatSubtitle(props.peer.name, direct.value, directory.identities.get(direct.value), pendingPresence.value))
const available = computed(() => (props.view.running || (props.view.starting === true && knownDirect.value)) &&
  (props.peer.online || knownDirect.value) && !direct.value?.nativeOnly &&
  (!group.value || group.value.state === 'joined' && !waitingForMember.value))
const composerStatus = computed(() => {
  if (props.view.starting && knownDirect.value || direct.value?.presencePending) return tr('正在确认在线状态，可以直接发消息。')
  if (!props.view.running) return tr(props.view.startupIssue
    ? nwtErrors[props.view.startupIssue] : '内网通兼容未运行，请在「设置 → 网络」中查看。')
  if (direct.value?.profilePending) return tr('已收到发现回应，正在连接对方并获取昵称。')
  if (!props.peer.online && knownDirect.value) return tr('对方当前离线，发送时会重新连接。')
  if (!props.peer.online) return tr(group.value
    ? '其他群成员均离线，有人上线后即可发送。' : '对方离线，上线后才能发送消息。')
  if (available.value && !canSendAttachments.value) return tr('此会话不支持部分附件，请移除后发送。')
  return group.value?.offlineMembers ? tr('部分群成员离线') : ''
})
const fileCap = computed(() => !!direct.value && (props.view.mode !== 'native' || direct.value.supportsFile === true))
const imageCap = computed(() => fileCap.value || (props.view.mode === 'native' && !!group.value))
const clipboardImageCap = computed(() => props.view.mode === 'native' && imageCap.value)
const imageAction = computed(() => props.view.mode === 'native' ? '发送图片' : '发送图片附件')
const { dragging, onDragOver, onDragLeave, onDrop } = useChatFileDrop(
  () => available.value && (fileCap.value || imageCap.value), sendDropped
)
const nudgeCap = computed(() => props.view.mode === 'native' && direct.value?.supportsNudge === true)
const ownerName = computed(() => group.value ? peers.value.find(p => p.uid === group.value!.owner)?.name : '')
const memberSummary = computed(() => {
  const current = group.value
  if (!current) return ''
  const status = current.state === 'invited' ? tr('群邀请') : current.state === 'waiting'
    ? tr('等待群主同步成员名单') : tr('{0} 位成员', { 0: current.members.length })
  return current.pendingInvitations ? status + ' · ' + tr('{0} 人待接受邀请', { 0: current.pendingInvitations }) : status
})
const mac = /Mac/i.test(navigator.platform)
const sendHint = computed(() => chatEnterHint(props.settings?.sendKey, mac))
function inlineAttachment(item: PendingAttachment): boolean {
  return !item.path || (clipboardImageCap.value && item.image && item.size > 0 && item.size <= NWT_MAX_INLINE_IMAGE_BYTES)
}
function supportsAttachment(item: PendingAttachment): boolean {
  return inlineAttachment(item) ? clipboardImageCap.value : fileCap.value
}
const canSendAttachments = computed(() => available.value && pendingAttachments.value.every(supportsAttachment))
const pasteHint = computed(() => fileCap.value
  ? clipboardImageCap.value ? '可粘贴截图或文件' : '可粘贴文件'
  : clipboardImageCap.value ? '可粘贴截图' : '输入消息')
const sendDisabled = computed(() => attachments.selecting.value || busy.value || attachmentsSending.value || !available.value ||
  (!draft.value.trim() && !pendingAttachments.value.length) ||
  !canSendAttachments.value)
const states: Record<NwtMessage['state'], string> = {
  received: '对方发来', sent: '已发出', partial: '已向部分群成员发出', pending: '等待回执', acknowledged: '对端已回执', unconfirmed: '未收到回执', failed: '发送失败'
}
async function answer(accept: boolean): Promise<void> {
  if (group.value && !busy.value) {
    busy.value = true
    await action(() => api.respondNwtGroup(group.value!.id, accept))
    busy.value = false
  }
}
function read(): void {
  if (!log.value || !caughtUp.value || !nearBottom() || document.visibilityState !== 'visible' || !document.hasFocus()) return
  emit('read', key.value)
  for (const id of loadedImageReads) void api.readNwt(key.value, id)
  loadedImageReads.clear()
}
// 在 DOM 更新前记录可见气泡。头部补页和尾部收信可能同时发生，不能用总高度之差恢复位置。
function readingAnchor(el: HTMLElement) {
  const top = el.getBoundingClientRect().top
  for (const row of el.querySelectorAll<HTMLElement>('[data-message-id]')) {
    const rect = row.getBoundingClientRect()
    if (rect.bottom > top) return { id: row.dataset.messageId, offset: rect.top - top }
  }
}
function restoreAnchor(el: HTMLElement, anchor: ReturnType<typeof readingAnchor>): void {
  if (!anchor) return
  const row = Array.from(el.querySelectorAll<HTMLElement>('[data-message-id]')).find(r => r.dataset.messageId === anchor.id)
  if (row) el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.offset
}

const highlighted = ref('')
let original: ReturnType<typeof readingAnchor>
let followLatest = false
function jumpToLatest(): void {
  const el = log.value
  if (!el) return
  el.focus({ preventScroll: true })
  // 同时作废查找面板里尚未返回的定位请求。关闭查找本身仍应还原原来的阅读位置。
  if (props.historyOpen) emit('closeFind', true)
  if (locatedId.value) {
    followLatest = true
    return
  }
  el.scrollTop = el.scrollHeight
  onScroll()
  retryLatest()
}
async function locate(id: string, query: string, current: () => boolean): Promise<boolean> {
  if (!await loadContext(id, () => props.historyOpen && current())) return false
  highlighted.value = nwtHitBubbleId(bubbles.value, id, query)
  await nextTick()
  const el = log.value
  if (!el || locatedId.value !== id || !current()) return false
  const row = el.querySelector<HTMLElement>('.row.highlight')
  if (!row) return false
  const details = row.querySelector('details')
  if (details) details.open = true
  hitPosition = centerNwtHit(el, row)
  return true
}
watch(() => props.historyOpen, open => {
  if (!open) {
    hitPosition = undefined
    highlighted.value = ''
    leaveContext()
  }
})
watch(() => latest.value?.id, (last, previous) => {
  if (locatedId.value && previous && last && latest.value?.state !== 'received') {
    followLatest = true
    emit('closeFind', true)
  }
})
watch(
  [() => messages.value[0]?.id, () => messages.value.at(-1)?.id, caughtUp, locatedId],
  async ([first, last, , located], [oldFirst, oldLast, , oldLocated]) => {
    if (located && !oldLocated && log.value) {
      original = readingAnchor(log.value)
    }
    if (located !== oldLocated) {
      if (!located) {
        await nextTick()
        const el = log.value
        if (!el || locatedId.value) return
        if (followLatest || !original) el.scrollTop = el.scrollHeight
        else restoreAnchor(el, original)
        original = undefined
        if (followLatest) retryLatest()
        followLatest = false
        onScroll()
      }
      return
    }
    if (!last) return
    const mine = messages.value.at(-1)?.state !== 'received'
    const follow = !located && (!oldLast || (last !== oldLast && (mine || nearBottom())))
    const anchor = !follow && first !== oldFirst && log.value ? readingAnchor(log.value) : undefined
    await nextTick()
    const el = log.value
    if (!el || locatedId.value !== located) return
    if (follow) el.scrollTop = el.scrollHeight
    else restoreAnchor(el, anchor)
    onScroll()
  },
  { immediate: true }
)
onMounted(() => { window.addEventListener('focus', read); document.addEventListener('visibilitychange', read) })
onUnmounted(() => {
  window.removeEventListener('focus', read)
  document.removeEventListener('visibilitychange', read)
})
async function action(run: () => Promise<NwtResult>): Promise<boolean> {
  notice.value = ''
  try {
    const result = await run()
    if (result !== 'ok') notice.value = nwtErrors[result]
    return result === 'ok' || result === 'partial-group'
  } catch { notice.value = nwtErrors.network; return false }
}

async function sendDropped(paths: string[]): Promise<void> {
  const target = key.value
  const isImage = (path: string): boolean => IMAGE_FILE_EXTENSIONS.some(ext => path.toLowerCase().endsWith(ext))
  const imagesOnly = !fileCap.value
  if (imagesOnly && paths.some(path => !isImage(path))) {
    notice.value = '内网通群聊支持拖入图片。'
    return
  }
  await action(async () => {
    const granted = await api.grantFilePaths(paths)
    if (granted.length !== paths.length) return 'file-unavailable'
    for (const path of granted) {
      const kind = (granted.length === 1 || imagesOnly) && isImage(path) ? 'image' : undefined
      const result = await api.offerNwtFile(target, kind, path)
      if (result !== 'ok') return result
    }
    return 'ok'
  })
}

async function submitAttachment(target: string, item: PendingAttachment, valid: () => boolean): Promise<boolean> {
  const current = (): boolean => valid() && key.value === target && available.value && supportsAttachment(item)
  if (!current()) return false
  try {
    let result: NwtResult
    if (item.path) {
      const [path] = await api.grantFilePaths([item.path])
      if (!current()) return false
      result = path ? await api.offerNwtFile(target, inlineAttachment(item) ? 'image' : undefined, path) : 'file-unavailable'
    } else {
      if (!item.file) return false
      const bytes = await item.file.arrayBuffer()
      if (!current()) return false
      result = bytes.byteLength && bytes.byteLength <= NWT_MAX_INLINE_IMAGE_BYTES
        ? await api.sendNwtImageBytes(target, bytes) : 'image-unavailable'
    }
    if (result !== 'ok' && current()) notice.value = nwtErrors[result]
    return result === 'ok' || result === 'partial-group'
  } catch {
    if (current()) notice.value = nwtErrors.network
    return false
  }
}

async function send(): Promise<void> {
  if (sendDisabled.value) return
  notice.value = ''
  const target = key.value
  const text = draft.value
  showFaces.value = false
  await attachments.send((item, valid) => submitAttachment(target, item, valid), text.trim() ? async () => {
    draft.value = ''
    return store.drafts.sendText(draftKey, { text }, () => action(() => api.sendNwt(target, text)))
  } : undefined)
}

function imageExtFromMime(type: string): string {
  if (type === 'image/jpeg') return '.jpg'
  if (type === 'image/webp') return '.webp'
  if (type === 'image/gif') return '.gif'
  if (type === 'image/bmp' || type === 'image/x-ms-bmp') return '.bmp'
  return '.png'
}
const clipboardImageMimes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/x-ms-bmp'])
function supportedImageName(name: string, type: string): boolean {
  const lower = name.toLowerCase()
  return clipboardImageMimes.has(type) || IMAGE_FILE_EXTENSIONS.some(ext => lower.endsWith(ext))
}
function supportedImageFile(file: File): boolean {
  return supportedImageName(file.name, file.type)
}
function queueImageFiles(files: File[]): void {
  let invalid = false
  for (const file of files) {
    const hasImageExtension = IMAGE_FILE_EXTENSIONS.some(ext => file.name.toLowerCase().endsWith(ext))
    const name = file.name && (hasImageExtension || file.name.includes('.'))
      ? file.name
      : tr('粘贴图片{0}', { 0: imageExtFromMime(file.type) })
    if (!supportedImageFile(file) || !file.size || file.size > NWT_MAX_INLINE_IMAGE_BYTES) { invalid = true; continue }
    attachments.add(file, name)
  }
  if (invalid) notice.value = nwtErrors['image-unavailable']
}

async function readClipboardImageFallback(token: number, epoch: number): Promise<void> {
  try {
    const bytes = await api.readImageFromClipboard()
    if (!attachments.isCurrent(token) || epoch !== pasteEpoch || !available.value || !clipboardImageCap.value || !bytes) return
    if (bytes.byteLength > NWT_MAX_INLINE_IMAGE_BYTES) {
      notice.value = nwtErrors['image-unavailable']
      return
    }
    attachments.add(new Blob([bytes], { type: 'image/png' }), tr('粘贴图片.png'))
  } catch {
    if (attachments.isCurrent(token) && epoch === pasteEpoch) notice.value = tr('无法读取剪贴板图片，请重新复制后粘贴。')
  }
}
function queueLocalFile(file: Pick<NwtClipboardFile, 'path' | 'name' | 'size'>, blob: File | null): void {
  const image = IMAGE_FILE_EXTENSIONS.some(ext => file.name.toLowerCase().endsWith(ext))
  if (!fileCap.value && !(clipboardImageCap.value && image && file.size > 0 && file.size <= NWT_MAX_INLINE_IMAGE_BYTES)) {
    notice.value = image ? nwtErrors['image-unavailable'] : tr('这个会话不支持接收普通文件。')
    return
  }
  attachments.add(blob, file.name, file.path, file.size)
}

async function queueNativeSelection(token: number, epoch: number): Promise<boolean> {
  const selected = await api.readNwtClipboardFiles().catch(() => [])
  if (!attachments.isCurrent(token) || epoch !== pasteEpoch || !available.value) return true
  if (!selected.length) return false
  notice.value = ''
  for (const file of selected) {
    if (file.directory) notice.value = nwtErrors['directory-unsupported']
    else queueLocalFile(file, null)
  }
  return true
}

async function onPaste(event: ClipboardEvent): Promise<void> {
  if (!available.value) return
  const token = attachments.token()
  const epoch = ++pasteEpoch
  const data = event.clipboardData
  const items = Array.from(data?.items ?? [])
  const files = data?.files.length ? Array.from(data.files)
    : items.filter(item => item.kind === 'file').map(item => item.getAsFile()).filter((file): file is File => !!file)
  const localPath = (file: File): string => (file as File & { path?: string }).path || ''
  if (files.some(file => localPath(file))) {
    event.preventDefault()
    notice.value = ''
    for (const file of files) {
      const path = localPath(file)
      if (path) queueLocalFile({ path, name: file.name, size: file.size }, file)
      else if (clipboardImageCap.value && supportedImageFile(file)) queueImageFiles([file])
    }
    return
  }

  // Rich text can carry a decorative image. Let the textarea paste its text normally.
  const plain = data?.getData('text/plain')
  const linux = /Linux/i.test(navigator.platform)
  const images = files.filter(supportedImageFile)
  const nativeSelection = (linux || mac) && event.isTrusted && !!(plain || images.length) && api.hasNwtClipboardFiles()
  if (nativeSelection) event.preventDefault()
  else if (plain) return
  if (images.length && !nativeSelection) {
    event.preventDefault()
    notice.value = ''
    if (clipboardImageCap.value) queueImageFiles(images)
    else notice.value = imageCap.value ? tr('请点输入框左侧的「＋」发送图片附件。') : tr('对方不支持接收图片。')
    return
  }
  if (!nativeSelection && (files.length || items.some(item => item.kind === 'file'))) {
    event.preventDefault()
    notice.value = tr(fileCap.value ? '请先把附件保存到本机，再复制文件或点「＋」发送。' : '这个会话不支持接收普通文件。')
    return
  }
  if ((linux || mac) && await queueNativeSelection(token, epoch)) return
  if (nativeSelection) {
    notice.value = nwtErrors['file-unavailable']
    return
  }
  if (clipboardImageCap.value) await readClipboardImageFallback(token, epoch)
}

function cancelAttachments(): void {
  pasteEpoch++
  attachments.clear()
  notice.value = ''
  inputEl.value?.focus()
}
function emojiProps(text: string) {
  const face = nwtFace(text)
  return { emoji: face?.symbol ?? text, text, label: face && tr(face.label) }
}
function chooseFace(face: string): void {
  const input = inputEl.value
  if (!input || !available.value) return
  input.setRangeText(face, input.selectionStart, input.selectionEnd, 'end')
  draft.value = input.value
  input.focus()
}
async function sendSticker(id: string): Promise<void> {
  if (!available.value || !clipboardImageCap.value || busy.value) return
  const target = key.value
  const epoch = pasteEpoch
  showFaces.value = false
  busy.value = true
  try {
    await action(async () => {
      const source = await api.getNwtStickerSource(target, id)
      if (!source) return 'image-unavailable'
      // Classic can render GIF animations and PNG. Stored still stickers use WebP.
      const bytes = source.ext === '.gif' ? source.bytes : await (await sourceToPngBlob(source.bytes, source.ext))?.arrayBuffer()
      if (key.value !== target || pasteEpoch !== epoch || !available.value) return 'disabled'
      return bytes ? api.sendNwtImageBytes(target, bytes) : 'image-unavailable'
    })
  } finally { busy.value = false }
}

function insertNewline(): void {
  const el = inputEl.value
  if (!el) return
  el.setRangeText('\n', el.selectionStart, el.selectionEnd, 'end')
  draft.value = el.value
}
function onKey(event: KeyboardEvent): void {
  if (isImeCompositionKey(event, composing.value)) return
  if (mac && event.isTrusted && event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey &&
      event.key.toLowerCase() === 'v' && available.value && api.hasNwtClipboardFiles()) {
    // Finder file selections can yield an empty Chromium paste event on macOS.
    event.preventDefault()
    if (!event.repeat) {
      const epoch = ++pasteEpoch
      void queueNativeSelection(attachments.token(), epoch).then(handled => {
        if (!handled && epoch === pasteEpoch) notice.value = nwtErrors['file-unavailable']
      })
    }
    return
  }
  if (isPlainEscape(event)) {
    if (showFaces.value) {
      event.preventDefault()
      showFaces.value = false
      inputEl.value?.focus()
      return
    }
    if (pendingAttachments.value.length && !attachmentsSending.value) {
      event.preventDefault()
      if (attachments.selecting.value) attachments.selecting.value = false
      else cancelAttachments()
    }
    return
  }
  if (event.key !== 'Enter') return
  const action = chatEnterAction(event, props.settings?.sendKey)
  if (action === 'native') return
  event.preventDefault()
  if (action === 'send') void send()
  else insertNewline()
}
</script>

<template>
  <section class="chat nwt-chat" :aria-label="tr('兼容会话')"
    @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop"
    @mouseup="textActions?.onMouseUp($event)" @keyup="textActions?.onKeyUp($event)" @contextmenu="textActions?.onContextMenu($event)">
    <div v-if="dragging" class="drop-mask">{{ tr('松手发送给 {0}', { 0: peer.name }) }}</div>
    <header class="head" data-window-drag>
      <GroupAvatar v-if="group" class="head-avatar" :icon-size="24" />
      <AvatarMark v-else class="head-avatar" :name="peer.name" :avatar="-1" :compat-ready="direct?.chatConnected" :compat-photo="nwtAvatarUrl(peer)" :presence="pendingPresence ? undefined : peer.online ? 'online' : 'offline'" />
      <div class="title-text" data-window-drag :title="[peer.name, memberSummary || subtitle?.full].filter(Boolean).join(' · ')">
        <div class="peer-heading">
          <h2 class="title pane-title truncate">{{ peer.name }}</h2>
          <NwtMark v-if="group || direct?.client === 'nwt'" :group="!!group" />
          <span v-else class="source">{{ direct?.client === 'unknown' ? tr('手动地址') : 'IP Messenger' }}</span>
        </div>
        <span v-if="group" class="subtitle">{{ memberSummary }}</span>
        <span v-else-if="subtitle?.text" class="subtitle">{{ subtitle.text }}</span>
      </div>
      <slot v-if="locatedId" name="history-status" :message-id="locatedId" />
      <button v-if="locatedId" type="button" class="inline-action" @click="emit('closeFind')">
        {{ tr('返回原位置') }}
      </button>
      <div class="head-actions">
        <button v-if="view.mode" ref="findButton" type="button" class="icon-control find-button"
          :aria-label="tr('查找聊天记录')" :aria-expanded="historyOpen"
          :title="tr('查找聊天记录') + (mac ? ' (⌘F)' : ' (Ctrl+F)')" @click="emit('find')">
          <PantryIcon name="search" size="action" />
        </button>
        <ChatHeaderMenu v-if="group?.state === 'joined' || direct?.ip" :ip="direct?.ip" v-slot="{ close }">
          <button v-if="group?.state === 'joined'" class="roster-button" type="button" :disabled="attachmentsSending"
            @click="close(); showRoster = true">
            <PantryIcon name="users" />{{ tr('查看群成员') }}
          </button>
        </ChatHeaderMenu>
      </div>
    </header>
    <NwtGroupMembers v-if="showRoster && group?.state === 'joined'" :group="group" :view="view" @chat="emit('chat', $event)" @close="showRoster = false" />

    <div class="body-wrap">
      <div ref="log" class="msgs" role="log" tabindex="-1" @scroll.passive="onScroll" :aria-label="tr('兼容会话')">
      <div ref="msgsContent" class="msgs-content">
      <p v-if="view.historyStorageError" class="contextual" role="alert">{{ tr('本机聊天记录保存异常，请检查磁盘空间和数据目录权限。') }}</p>
      <button v-if="before" type="button" class="history-earlier" :disabled="loading" @click="loadOlder">{{ tr('加载更早的记录') }}</button>
      <MessageTimeline>
      <template v-for="(m, index) in bubbles" :key="m.id">
        <div v-if="shouldShowSeparator(m.at, index ? bubbles[index - 1].at : null)" class="sep">{{ separatorTime(m.at) }}</div>
        <div v-if="m.notice === 'nudge' || m.notice === 'outgoing-nudge'" class="system-line" :data-message-id="m.id">{{ tr(nwtNoticeText[m.notice]) }}</div>
        <article v-else class="row" :data-message-id="m.id"
          :class="[m.state === 'received' ? 'peer' : 'mine', { highlight: m.id === highlighted, continues: continues[index] }]">
          <AvatarMark v-if="group && m.sender && m.state === 'received'" class="msg-avatar" :avatar="-1" :name="m.sender"
            :compat-photo="m.senderUid ? memberPhotos.get(m.senderUid) : undefined" />
          <div class="message-stack" :class="{ 'file-stack': m.file, 'image-stack': m.imageKey }">
            <template v-if="group && m.sender && m.state === 'received'">
              <button v-if="m.senderUid && m.senderUid !== selfUid" type="button" class="sender" :disabled="attachmentsSending"
                :title="tr('与{0}私聊', { 0: m.sender })" @click="emit('chat', m.senderUid, { id: m.sourceId ?? m.id, name: m.sender })">{{ m.sender }}</button>
              <span v-else class="sender">{{ m.sender }}</span>
            </template>
            <NwtInlineImage v-if="m.imageKey" :viewer-id="m.viewerId" :mine="m.state !== 'received'" @loaded="onImageLoaded(m.imageReadId)" />
            <p v-else-if="m.loadingImage" class="bubble image-notice" role="status">{{ tr('正在加载图片') }}</p>
            <p v-else-if="m.imageError" class="bubble image-notice">
              <span>{{ tr(m.imageError) }}<template v-if="m.imagePort"> (TCP {{ m.imagePort }})</template></span>
              <button v-if="m.retryKey" class="inline-action" type="button" :disabled="!available" @click="action(() => api.retryNwtImage(m.retryKey!))">{{ tr('重新接收图片') }}</button>
            </p>
            <details v-else-if="m.notice && m.text" class="bubble notice-details"><summary>{{ tr(nwtNoticeText[m.notice]) }}</summary><p>{{ m.text }}</p></details>
            <p v-else-if="m.notice" class="bubble image-notice">{{ tr(nwtNoticeText[m.notice]) }}</p>
            <p v-else-if="m.text" class="bubble" data-copy-message>
              <template v-for="(part, i) in m.segments" :key="i">
                <button v-if="part.url" class="text-link" type="button" @click.stop="api.openUrl(part.url)">{{ part.text }}</button>
                <CompatEmoji v-else-if="part.emoji" v-bind="emojiProps(part.text)" />
                <template v-else>{{ part.text }}</template>
              </template>
            </p>
            <NwtFileCard v-if="m.file" :id="m.id" :file="m.file" :received="m.state === 'received'" :mode="mode ?? 'ipmsg'"
              :can-direct="mode === 'native' && running && canRequestNwtDirectFile(direct, m)"
              :available="available" :can-cancel="direct?.client === 'nwt'" :running="running" @action="action" />
          </div>
          <template v-if="m.state !== 'received' && !m.file">
            <MessageReceipt v-if="m.state === 'sent' || m.state === 'acknowledged'" :class="m.state"
              :label="tr(states[m.state])" :at="m.at" :acknowledged="m.state === 'acknowledged'" />
            <small v-else class="text-receipt attention" :class="m.state">{{ tr(states[m.state]) }}</small>
          </template>
        </article>
      </template>
      </MessageTimeline>
      </div>
      </div>
      <ChatNavigation :unread="conversation?.unread ?? 0" :muted="!!conversation?.muted"
        :notice="canRetryLatest ? tr('无法加载最新消息，请重试。') : ''"
        :show-latest="showLatest" @latest="jumpToLatest" />
    </div>

    <footer class="input-area">
      <div v-if="direct?.nativeOnly" class="contextual" role="status">{{ tr(nwtErrors['native-only']) }}</div>
      <div v-else-if="waitingForMember" class="contextual" role="status">
        {{ tr(group?.pendingInvitations ? '群邀请已发出，等待对方接受。' : '群内尚无其他成员。') }}
      </div>
      <div v-else-if="group?.state === 'left'" class="contextual">{{ tr('已退出此群，仍可查看聊天记录。') }}</div>
      <div v-else-if="group && group.state !== 'joined'" class="invite-state">
        <p>{{ group.state === 'invited' && ownerName ? tr('{0} 邀请你加入这个群', { 0: ownerName }) : tr(group.state === 'invited' ? '收到内网通群邀请' : '等待群主同步成员名单') }}</p>
        <div v-if="group.state === 'invited'" class="invite-actions">
          <button class="send invite-button" type="button" :disabled="busy || !peer.online" @click="answer(true)">{{ tr('接受邀请') }}</button>
          <button class="file-action" type="button" :disabled="busy || !peer.online" @click="answer(false)">{{ tr('拒绝邀请') }}</button>
        </div>
        <small v-if="notice" role="status">{{ tr(notice) }}</small>
      </div>
      <template v-else>
        <p v-if="composerStatus" id="nwt-composer-status" class="tool-hint" role="status">{{ composerStatus }}</p>
        <PendingAttachments
          v-if="pendingAttachments.length"
          v-model:selecting="attachments.selecting.value"
          :items="pendingAttachments"
          :busy="attachmentsSending"
          :failed="attachmentsFailed"
          @remove-many="attachments.removeMany"
          @remove="attachments.remove"
          @cancel="cancelAttachments"
        />
        <small v-if="notice" class="notice" role="status">{{ tr(notice) }}</small>
        <ChatComposer :draft="draft" :composing="composing" :disabled="sendDisabled"
          :sending="attachmentsSending" :count="pendingAttachments.length"
          :hint="available && !attachments.selecting.value ? sendHint : undefined"
          @send="send" @tools="showFaces = false">
          <template #tools>
            <button v-if="imageCap" type="button" :disabled="!available"
              @click="action(() => api.offerNwtFile(key, 'image'))">
              <PantryIcon name="image" />{{ tr(imageAction) }}
            </button>
            <button v-if="fileCap" type="button" :disabled="!available" @click="action(() => api.offerNwtFile(key))">
              <PantryIcon name="file" />{{ tr('发送文件') }}
            </button>
            <ChatCaptureButton :conv-id="nwtCaptureId(view.mode, key)" :settings="settings" />
            <ChatNudgeButton v-if="nudgeCap" :online="available && peer.online" :send="() => api.nudgeNwt(key)" />
          </template>
          <template v-if="view.mode === 'native' && (group || direct?.uid)" #emoji>
            <EmojiPicker v-model:open="showFaces" :composing="composing" :disabled="!available"
              :sticker-enabled="available && clipboardImageCap && !busy"
              :sections="nwtEmojiSections" @select="chooseFace" @sticker="sendSticker" />
          </template>
          <textarea
            ref="inputEl"
            v-model="draft"
            class="input"
            :disabled="!available"
            :aria-label="tr('输入消息')"
            :placeholder="available ? tr('输入消息…') : undefined"
            :title="available ? tr(pasteHint) : undefined"
            :aria-describedby="[composerStatus && 'nwt-composer-status', available && !attachments.selecting.value && 'composer-send-hint'].filter(Boolean).join(' ')"
            @keydown="onKey"
            @paste="onPaste"
            @compositionstart="composing = true"
            @compositionend="composing = false"
          ></textarea>
        </ChatComposer>
      </template>
    </footer>
    <ChatTextActions ref="textActions" />
  </section>
</template>

<style scoped src="../styles/chat-surface.css"></style>
<style scoped>
.nwt-chat { width: 100%; }
.peer-heading { display: flex; align-items: center; gap: 6px; min-width: 0; }
.source { flex: none; max-width: 50%; overflow: hidden; text-overflow: ellipsis; border: 1px solid var(--primary-border); border-radius: 5px; padding: 0 5px; color: var(--primary-hover); white-space: nowrap; font-size: 11px; }
.history-earlier { display: block; margin: 8px auto; color: var(--primary); background: transparent; border: none; font: inherit; cursor: pointer; }
.msgs { background: var(--bg-chat); }
/* 缩略图可能比回执的最小高度还矮，例如裁下的一行截图。 */
.row.mine > .image-stack { align-self: center; }
.row.highlight .message-stack:not(:has(.bubble)), .row.highlight .bubble {
  outline: 2px solid var(--primary);
  outline-offset: 3px;
}
.row.highlight .message-stack { border-radius: var(--radius-control); }
.head .inline-action { flex: none; white-space: nowrap; }
@container (max-width: 400px) {
  .inline-titlebar .head .inline-action { max-width: 7em; white-space: normal; line-height: 1.3; }
}
.bubble { margin: 0; }
.bubble.image-notice { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; color: var(--text-2); font-size: var(--font-sm); }
.notice-details summary { cursor: pointer; color: var(--text-2); }
.notice-details p { margin: 6px 0 0; white-space: pre-wrap; }
.inline-action, .file-action {
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--primary);
  font-size: var(--font-xs);
  min-height: 26px;
  padding: 3px 8px;
  cursor: pointer;
}
.inline-action:hover:enabled, .file-action:hover:enabled { background: var(--primary-weak); }
.inline-action:disabled, .file-action:disabled { color: var(--text-3); cursor: default; }
.contextual, .invite-state small { color: var(--text-2); font-size: var(--font-xs); }
.contextual { margin: 0 0 7px; }
.nwt-chat .head-avatar.group-avatar { color: var(--primary-hover); }
.invite-state p { margin: 0 0 10px; color: var(--text-1); }
.invite-actions { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.invite-button {
  min-width: 88px;
  height: 32px;
  padding: 0 16px;
  background: var(--primary);
  color: var(--on-primary);
  border: 0;
  border-radius: var(--radius-control);
  cursor: pointer;
}
.invite-button:hover:enabled { background: var(--primary-hover); }
.invite-button:disabled { background: var(--surface-hover); color: var(--text-3); cursor: default; }
.notice { margin-right: auto; color: var(--danger); font-size: var(--font-xs); }
button:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
</style>
