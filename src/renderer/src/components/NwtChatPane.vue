<script setup lang="ts">
import { useNwtHistory } from '../utils/use-nwt-history'
import ChatTextActions from './ChatTextActions.vue'
import ChatNudgeButton from './ChatNudgeButton.vue'
import NwtMark from './NwtMark.vue'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  NWT_MAX_INLINE_IMAGE_BYTES,
  canRetryNwtImage,
  isNwtGroup,
  isKnownNwtPeer,
  nwtAvatarUrl,
  nwtKey,
  nwtImageFailureText,
  nwtNoticeText,
  type NwtMessage,
  type NwtContact,
  type NwtClipboardFile,
  type NwtView,
  type NwtResult
} from '../../../shared/nwt'
import { IMAGE_FILE_EXTENSIONS } from '../../../shared/media'
import { useNwtStore } from '../stores/nwt'
import { tr } from '../utils/i18n'
import { nwtErrors } from '../utils/nwt-feedback'
import { isImeCompositionKey } from '../utils/ime'
import { shouldShowSeparator, textParts } from '../utils/message-row'
import { separatorTime } from '../utils/time'
import { usePendingAttachments, type PendingAttachment } from '../utils/pending-attachments'
import { useChatFileDrop } from '../utils/chat-file-drop'
import { useChatInputResize } from '../utils/chat-input-resize'
import CompatEmoji from './CompatEmoji.vue'
import EmojiPicker from './EmojiPicker.vue'
import { sourceToPngBlob } from '../utils/clipboard'
import MessageTimeline from './MessageTimeline.vue'
import NwtInlineImage from './NwtInlineImage.vue'
import { nwtEmojiSections, nwtFace, splitNwtEmojiText } from '../utils/nwt-emoji'
import GroupAvatar from './GroupAvatar.vue'
import AvatarMark from './AvatarMark.vue'
import PantryIcon from './PantryIcon.vue'
import PendingAttachments from './PendingAttachments.vue'
import NwtFileCard from './NwtFileCard.vue'

const NwtGroupMembers = defineAsyncComponent(() => import('./NwtGroupMembers.vue'))
const showRoster = ref(false)
const textActions = ref<InstanceType<typeof ChatTextActions> | null>(null)
const props = defineProps<{ peer: NwtContact; view: NwtView; sendKey?: 'enter' | 'ctrlEnter' }>()
const api = window.pantry
const emit = defineEmits<{ read: [ip: string]; chat: [uid: string, source?: {id: string; name: string}] }>()
const store = useNwtStore()
const conversationKey = nwtKey(props.peer)
const savedDraft = store.drafts.get(conversationKey)
const draft = ref(savedDraft?.text ?? '')
const composing = ref(false)
const notice = ref('')
const showFaces = ref(false)
const busy = ref(false)
const log = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLTextAreaElement | null>(null)
defineExpose({ focusInput: () => inputEl.value?.focus() })
const loadedImageReads = new Set<string>()
const attachments = usePendingAttachments()
const { items: pendingAttachments, busy: attachmentsSending, failed: attachmentsFailed } = attachments
const { inputShellHeight, startInputResize } = useChatInputResize()
for (const item of savedDraft?.attachments ?? []) attachments.add(item.file, item.name, item.path, item.size)
store.drafts.delete(conversationKey)
onBeforeUnmount(() => {
  const pending = attachmentsSending.value ? [] : pendingAttachments.value
  if (draft.value || pending.length) store.drafts.set(conversationKey, {
    text: draft.value, attachments: pending.map(({ file, name, path, size }) => ({ file, name, path, size }))
  })
})
let atBottom = true
let pasteEpoch = 0

function nearBottom(): boolean {
  const el = log.value
  return !el || el.scrollHeight - el.clientHeight - el.scrollTop <= 24
}
function onScroll(): void { atBottom = nearBottom() }
async function onImageLoaded(readId?: string): Promise<void> {
  if (readId) { loadedImageReads.add(readId); read() }
  if (!atBottom) return
  await nextTick()
  if (log.value && atBottom) log.value.scrollTop = log.value.scrollHeight
}
const key = computed(() => nwtKey(props.peer))
const group = computed(() => isNwtGroup(props.peer) ? props.peer : undefined)
const direct = computed(() => isNwtGroup(props.peer) ? undefined : props.peer)
const memberPhotos = computed(() => new Map(props.view.peers.filter(p => p.uid && p.avatarDigest)
  .map(p => [p.uid, nwtAvatarUrl(p)] as const)))
const waitingForMember = computed(() => group.value?.pendingInvitations !== undefined && group.value.members.length < 2)
const { messages, before, loading, loadOlder } = useNwtHistory(() => props.view, () => key.value)
async function earlier(): Promise<void> {
  const el = log.value
  if (!el) return
  const height = el.scrollHeight, top = el.scrollTop
  if (await loadOlder()) { await nextTick(); el.scrollTop = top + el.scrollHeight - height }
}
type DisplayBubble = NwtMessage & { sourceId?: string; imageKey?: string; viewerId?: string; loadingImage?: boolean; imageReadId?: string; imageError?: string; imagePort?: number; retryKey?: string }
const bubbles = computed(() => messages.value.flatMap<DisplayBubble>(m => {
  if (!m.parts?.length) return [m]
  return m.parts.map((part, index) => ({
    ...m, sourceId: m.id, id: m.id + '/' + index,
    text: part.kind === 'text' ? part.text : '',
    imageKey: part.kind === 'image' && part.state === 'ready' ? part.key : undefined,
    viewerId: part.kind === 'image' ? part.viewerId : undefined,
    imageReadId: part.kind === 'image' && !m.text && m.state === 'received' && !group.value ? m.id : undefined,
    loadingImage: part.kind === 'image' && part.state === 'loading',
    imageError: part.kind === 'image' && part.state === 'failed' && part.reason ? nwtImageFailureText[part.reason]
      : part.kind === 'unavailable' && part.image ? '无法识别对方发送的图片引用' : undefined,
    retryKey: part.kind === 'image' && canRetryNwtImage(part) ? part.key : undefined,
    imagePort: part.kind === 'image' && part.state === 'failed' && ['connect', 'refused', 'unreachable', 'timeout', 'permission'].includes(part.reason ?? '') ? part.port : undefined,
    notice: (part.kind === 'image' && part.state === 'failed' ? 'native-image-unavailable'
      : part.kind === 'unavailable' ? (part.image ? 'native-image-unavailable' : 'native-media') : undefined) as NwtMessage['notice']
  })).filter(part => part.text || part.imageKey || part.loadingImage || part.imageError || part.notice || part.file)
}))
const knownDirect = computed(() => props.view.mode === 'native' && isKnownNwtPeer(direct.value))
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
const ownerName = computed(() => group.value ? props.view.peers.find(p => p.uid === group.value!.owner)?.name : '')
const memberSummary = computed(() => group.value ? tr('{0} 位成员', { 0: group.value.members.length }) : '')
const mac = /Mac/i.test(navigator.platform)
const sendHint = computed(() => props.sendKey === 'ctrlEnter'
  ? mac ? tr('⌘+Enter 发送，Enter 换行') : tr('Ctrl+Enter 发送，Enter 换行')
  : tr('Enter 发送，Shift+Enter 换行'))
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
const sendDisabled = computed(() => busy.value || attachmentsSending.value || !available.value ||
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
  if (document.visibilityState !== 'visible' || !document.hasFocus()) return
  emit('read', key.value)
  for (const id of loadedImageReads) void api.readNwt(key.value, id)
  loadedImageReads.clear()
}
watch(() => messages.value[messages.value.length - 1]?.id, async (next, previous) => {
  if (!next) return
  const mine = messages.value[messages.value.length - 1]?.state !== 'received'
  const follow = !previous || mine || nearBottom()
  await nextTick()
  if (log.value && follow) { atBottom = true; log.value.scrollTop = log.value.scrollHeight }
  read()
}, { immediate: true })
watch([key, () => props.view.mode], () => {
  showFaces.value = false
  pasteEpoch++
  attachments.clear()
  notice.value = ''
})
onMounted(() => { window.addEventListener('focus', read); document.addEventListener('visibilitychange', read) })
onUnmounted(() => {
  window.removeEventListener('focus', read)
  document.removeEventListener('visibilitychange', read)
  pasteEpoch++
  attachments.clear()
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
  const originalDraft = draft.value
  showFaces.value = false
  const generation = attachments.token()
  await attachments.send((item, valid) => submitAttachment(target, item, valid), text.trim() ? async () => {
    draft.value = ''
    const restore = (): void => {
      if (!attachments.isCurrent(generation) || key.value !== target) return
      draft.value = originalDraft + (draft.value ? '\n' + draft.value : '')
    }
    try {
      const result = await api.sendNwt(target, text)
      const ok = result === 'ok' || result === 'partial-group'
      const current = attachments.isCurrent(generation) && key.value === target
      if (result !== 'ok' && current) notice.value = nwtErrors[result]
      if (!ok) restore()
      return ok
    } catch (error) {
      notice.value = nwtErrors.network
      restore()
      throw error
    }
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
    else notice.value = imageCap.value ? tr('请使用工具栏发送图片附件。') : tr('对方不支持接收图片。')
    return
  }
  if (!nativeSelection && (files.length || items.some(item => item.kind === 'file'))) {
    event.preventDefault()
    notice.value = tr(fileCap.value ? '请先把附件保存到本机，再复制文件或用工具栏发送。' : '这个会话不支持接收普通文件。')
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
function messageTextParts(text: string) {
  return textParts(text).flatMap<{ text: string; url?: string; emoji?: boolean }>(
    span => span.url ? [span] : splitNwtEmojiText(span.text)
  )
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
  if (event.key === 'Escape') {
    if (showFaces.value) {
      event.preventDefault()
      showFaces.value = false
      inputEl.value?.focus()
      return
    }
    if (pendingAttachments.value.length && !attachmentsSending.value) {
      event.preventDefault()
      cancelAttachments()
    }
    return
  }
  if (event.key !== 'Enter' || event.shiftKey || event.altKey) return
  const modified = event.ctrlKey || event.metaKey
  if ((props.sendKey === 'ctrlEnter') === modified) {
    event.preventDefault()
    void send()
    return
  }
  if (props.sendKey !== 'ctrlEnter' && modified) {
    event.preventDefault()
    insertNewline()
  }
}
</script>

<template>
  <section class="chat nwt-chat" :aria-label="tr('兼容会话')"
    @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop"
    @mouseup="textActions?.onMouseUp($event)" @keyup="textActions?.onKeyUp($event)" @contextmenu="textActions?.onContextMenu($event)">
    <div v-if="dragging" class="drop-mask">{{ tr('松手发送给 {0}', { 0: peer.name }) }}</div>
    <header class="head">
      <GroupAvatar v-if="group" class="head-avatar" :icon-size="24" />
      <AvatarMark v-else class="head-avatar" :name="peer.name" :avatar="-1" :compat-ready="direct?.chatConnected" :compat-photo="nwtAvatarUrl(peer)" :presence="direct?.profilePending || direct?.presencePending ? undefined : peer.online ? 'online' : 'offline'" />
      <div class="title-text">
        <div class="peer-heading">
          <h2 class="title" :title="peer.name">{{ peer.name }}</h2>
          <NwtMark v-if="group || direct?.client === 'nwt'" :size="19" :group="!!group" />
          <span v-else class="source">{{ direct?.client === 'unknown' ? tr('手动地址') : 'IP Messenger' }}</span>
        </div>
        <span v-if="group" class="subtitle">
          {{ group.state === 'invited' ? tr('群邀请') : group.state === 'waiting' ? tr('等待群主同步成员名单') : memberSummary }}
          <template v-if="group.pendingInvitations"> · {{ tr('{0} 人待接受邀请', { 0: group.pendingInvitations }) }}</template>
        </span>
        <span v-else class="subtitle" :title="direct?.ip">
          <span class="state-word" :class="{ on: peer.online }">{{ direct?.profilePending ? tr('等待资料') : direct?.presencePending || view.starting && knownDirect ? tr('待确认') : peer.online ? tr('在线') : tr('离线') }}</span>
          <template v-if="direct?.ip"> · {{ direct.ip }}</template>
        </span>
      </div>
      <button v-if="group?.state === 'joined'" class="roster-button icon-control" type="button" :disabled="attachmentsSending"
        :aria-label="tr('查看群成员')" :title="tr('查看群成员')" @click="showRoster = true"><PantryIcon name="users" /></button>
    </header>
    <NwtGroupMembers v-if="showRoster && group?.state === 'joined'" :group="group" :view="view" @chat="emit('chat', $event)" @close="showRoster = false" />

    <div ref="log" class="msgs" role="log" @scroll.passive="onScroll" :aria-label="tr('兼容会话')">
      <p v-if="view.historyStorageError" class="contextual" role="alert">{{ tr('本机聊天记录保存异常，请检查磁盘空间和数据目录权限。') }}</p>
      <button v-if="before" type="button" class="history-earlier" :disabled="loading" @click="earlier">{{ tr('加载更早的记录') }}</button>
      <MessageTimeline>
      <template v-for="(m, index) in bubbles" :key="m.id">
        <div v-if="shouldShowSeparator(m.at, index ? bubbles[index - 1].at : null)" class="sep">{{ separatorTime(m.at) }}</div>
        <div v-if="m.notice === 'nudge' || m.notice === 'outgoing-nudge'" class="system-line">{{ tr(nwtNoticeText[m.notice]) }}</div>
        <article v-else class="row" :class="m.state === 'received' ? 'peer' : 'mine'">
          <AvatarMark v-if="group && m.sender && m.state === 'received'" class="msg-avatar" :avatar="-1" :name="m.sender"
            :compat-photo="m.senderUid ? memberPhotos.get(m.senderUid) : undefined" />
          <div class="message-stack" :class="{ 'file-stack': m.file }">
            <template v-if="group && m.sender && m.state === 'received'">
              <button v-if="m.senderUid && m.senderUid !== view.selfUid" type="button" class="sender" :disabled="attachmentsSending"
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
              <template v-for="(part, i) in messageTextParts(m.text)" :key="i">
                <button v-if="part.url" class="text-link" type="button" @click.stop="api.openUrl(part.url)">{{ part.text }}</button>
                <CompatEmoji v-else-if="part.emoji" v-bind="emojiProps(part.text)" />
                <template v-else>{{ part.text }}</template>
              </template>
            </p>
            <NwtFileCard v-if="m.file" :id="m.id" :file="m.file" :received="m.state === 'received'" :mode="view.mode ?? 'ipmsg'"
              :available="available" :can-cancel="direct?.client === 'nwt'" :running="view.running" @action="action" />
            <small v-if="m.state !== 'received' && !m.file" class="message-meta">{{ tr(states[m.state]) }}</small>
          </div>
        </article>
      </template>
      </MessageTimeline>
    </div>

    <footer class="input-area">
      <div class="input-resizer" aria-hidden="true" @pointerdown="startInputResize"></div>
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
        <div v-if="fileCap || nudgeCap || view.mode === 'native'" class="toolbar" role="toolbar" :aria-label="tr('兼容会话')">
          <EmojiPicker v-if="view.mode === 'native' && (group || direct?.uid)" v-model:open="showFaces" :composing="composing"
            :disabled="!available" :sticker-enabled="available && clipboardImageCap && !busy"
            :sections="nwtEmojiSections" @select="chooseFace" @sticker="sendSticker" />
          <span v-if="imageCap" class="tool-wrap" :data-tip="tr(imageAction)">
            <button class="icon-control tool" type="button" :aria-label="tr(imageAction)" :disabled="!available"
              @click="action(() => api.offerNwtFile(key, 'image'))"><PantryIcon name="image" size="action" /></button>
          </span>
          <span v-if="fileCap" class="tool-wrap" :data-tip="tr('发送文件')">
            <button class="icon-control tool" type="button" :aria-label="tr('发送文件')" :disabled="!available"
              @click="action(() => api.offerNwtFile(key))"><PantryIcon name="file" size="action" /></button>
          </span>
          <ChatNudgeButton v-if="nudgeCap" :online="available && peer.online" :send="() => api.nudgeNwt(key)" />
        </div>
        <p v-if="composerStatus" id="nwt-composer-status" class="contextual" role="status">{{ composerStatus }}</p>
        <PendingAttachments
          v-if="pendingAttachments.length"
          :items="pendingAttachments"
          :busy="attachmentsSending"
          :failed="attachmentsFailed"
          :available="canSendAttachments"
          @remove="attachments.remove"
          @cancel="cancelAttachments"
        />
        <div class="input-shell" :style="{ height: `${inputShellHeight}px` }">
          <textarea
            ref="inputEl"
            v-model="draft"
            class="input"
            :disabled="!available"
            :aria-label="tr('输入消息')"
            :placeholder="available ? tr('输入消息…') : undefined"
            :title="available ? tr(pasteHint) : undefined"
            :aria-describedby="[composerStatus && 'nwt-composer-status', available && 'nwt-composer-send-hint'].filter(Boolean).join(' ')"
            @keydown="onKey"
            @paste="onPaste"
            @compositionstart="composing = true"
            @compositionend="composing = false"
          ></textarea>
        </div>
        <div class="input-bar">
          <small v-if="notice" class="notice" role="status">{{ tr(notice) }}</small>
          <span v-if="available" id="nwt-composer-send-hint" class="send-hint">{{ sendHint }}</span>
          <button class="send" type="button" :disabled="sendDisabled" @click="send">{{ attachmentsSending ? tr('正在发送…') : pendingAttachments.length ? tr('发送（{0}）', { 0: pendingAttachments.length }) : tr('发送') }}</button>
        </div>
      </template>
    </footer>
    <ChatTextActions ref="textActions" />
  </section>
</template>

<style scoped src="../styles/chat-surface.css"></style>
<style scoped src="../styles/message-surface.css"></style>
<style scoped>
.nwt-chat { width: 100%; }
.nwt-chat .head { flex-shrink: 0; }
.peer-heading { display: flex; align-items: center; gap: 8px; min-width: 0; }
.source { flex: none; border: 1px solid var(--primary-border); border-radius: 5px; padding: 0 5px; color: var(--primary-hover); white-space: nowrap; font-size: 11px; }
.nwt-chat .title { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nwt-chat .title-text { flex: 1; }
.nwt-chat .subtitle { display: block; overflow: hidden; text-overflow: ellipsis; }
.history-earlier { display: block; margin: 8px auto; color: var(--primary); background: transparent; border: none; font: inherit; cursor: pointer; }
.msgs { background: var(--bg-chat); }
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
.message-meta, .contextual, .invite-state small { color: var(--text-2); font-size: var(--font-xs); }
.message-meta { align-self: flex-end; margin: 1px 3px 0; }
.row.peer .message-meta { align-self: flex-start; }
.input { position: relative; display: block; width: 100%; height: 100%; border: 0; outline: 0; resize: none; font: inherit; font-size: 14px; line-height: 1.5; background: transparent; color: var(--text-1); padding: 5px 0 0; user-select: text; }
.input::placeholder { color: var(--text-3); }
.contextual { margin: 0 0 7px; }
.nwt-chat .head-avatar.group-avatar { color: var(--primary-hover); }
.roster-button { flex: none; margin-inline-start: auto; }
.contextual[role='status'] { margin: 0; }
.invite-state p { margin: 0 0 10px; color: var(--text-1); }
.invite-actions { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.invite-button { min-width: 88px; }
.notice { margin-right: auto; color: var(--danger); font-size: var(--font-xs); }
button:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  .send { transition: none; }
  .send:active:not(:disabled) { transform: none; }
}
</style>
