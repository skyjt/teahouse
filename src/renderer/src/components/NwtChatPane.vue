<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { NButton, NInput } from 'naive-ui'
import { canRetryNwtImage, isNwtGroup, nwtKey, nwtMessageKey, nwtImageFailureText, nwtNoticeText, type NwtMessage, type NwtContact, type NwtView, type NwtResult } from '../../../shared/nwt'
import { tr } from '../utils/i18n'
import { nwtErrors } from '../utils/nwt-feedback'
import { formatBytes } from '../utils/format'
import { isImeCompositionKey } from '../utils/ime'
import CompatEmoji from './CompatEmoji.vue'
import NwtInlineImage from './NwtInlineImage.vue'
import { splitNwtEmojiText } from '../utils/nwt-emoji'
import AvatarMark from './AvatarMark.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ peer: NwtContact; view: NwtView; sendKey?: 'enter' | 'ctrlEnter' }>()
const api = window.pantry
const emit = defineEmits<{ read: [ip: string] }>()
const draft = ref('')
const composing = ref(false)
const notice = ref('')
const showFaces = ref(false)
const faces = ['😀', '😍', '👍', '🍎'] as const
const busy = ref(false)
const log = ref<HTMLElement | null>(null)
const loadedImageReads = new Set<string>()
let atBottom = true
function onScroll(): void {
  const el = log.value
  if (el) atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 8
}
async function onImageLoaded(readId?: string): Promise<void> {
  if (readId) { loadedImageReads.add(readId); read() }
  if (!atBottom) return
  await nextTick()
  if (log.value && atBottom) log.value.scrollTop = log.value.scrollHeight
}
const key = computed(() => nwtKey(props.peer))
const group = computed(() => isNwtGroup(props.peer) ? props.peer : undefined)
const direct = computed(() => isNwtGroup(props.peer) ? undefined : props.peer)
const waitingForMember = computed(() => group.value?.pendingInvitations !== undefined && group.value.members.length < 2)
const messages = computed(() => props.view.messages.filter(m => nwtMessageKey(m) === key.value))
type DisplayBubble = NwtMessage & { imageKey?: string; loadingImage?: boolean; imageReadId?: string; imageError?: string; imagePort?: number; retryKey?: string }
const bubbles = computed(() => messages.value.flatMap<DisplayBubble>(m => {
  if (!m.parts?.length) return [m]
  return m.parts.map((part, index) => ({
    ...m, id: m.id + '/' + index,
    text: part.kind === 'text' ? part.text : '',
    imageKey: part.kind === 'image' && part.state === 'ready' ? part.key : undefined,
    imageReadId: part.kind === 'image' && !m.text && m.state === 'received' && !group.value ? m.id : undefined,
    loadingImage: part.kind === 'image' && part.state === 'loading',
    imageError: part.kind === 'image' && part.state === 'failed' && part.reason ? nwtImageFailureText[part.reason]
      : part.kind === 'unavailable' && part.image ? '无法识别对方发送的图片引用' : undefined,
    retryKey: part.kind === 'image' && canRetryNwtImage(part) ? part.key : undefined,
    imagePort: part.kind === 'image' && part.state === 'failed' && ['connect', 'refused', 'unreachable', 'timeout', 'permission'].includes(part.reason ?? '') ? part.port : undefined,
    notice: part.kind === 'image' && part.state === 'failed' ? 'native-image-unavailable'
      : part.kind === 'unavailable' ? (part.image ? 'native-image-unavailable' : 'native-media') : undefined
  }))
}))
const available = computed(() => props.view.running && props.peer.online && !direct.value?.nativeOnly &&
  (!group.value || group.value.state === 'joined' && !waitingForMember.value))
const fileCap = computed(() => !!direct.value && (props.view.mode !== 'native' || direct.value.supportsFile))
const imageCap = computed(() => fileCap.value || (props.view.mode === 'native' && !!group.value))
const imageAction = computed(() => props.view.mode === 'native' ? '发送图片' : '发送图片附件')
const nudgeCap = computed(() => props.view.mode === 'native' && direct.value?.supportsNudge === true)
async function answer(accept: boolean): Promise<void> {
  if (group.value && !busy.value) {
    busy.value = true
    await action(() => api.respondNwtGroup(group.value!.id, accept))
    busy.value = false
  }
}
const states: Record<NwtMessage['state'], string> = {
  received: '对方发来', sent: '已发出', partial: '已向部分群成员发出', pending: '等待回执', acknowledged: '对端已回执', unconfirmed: '未收到回执', failed: '发送失败'
}
const fileStates = { offered: '另存为…', saving: '正在接收', saved: '文件已保存', failed: '文件传输失败',
  waiting: '等待对端领取', served: '文件数据已发出', expired: '领取已过期', declining: '正在拒收', declined: '已拒收', cancelled: '已取消发送' } as const
function read(): void {
  if (document.visibilityState !== 'visible' || !document.hasFocus()) return
  emit('read', key.value)
  for (const id of loadedImageReads) void api.readNwt(key.value, id)
  loadedImageReads.clear()
}
watch(() => messages.value[messages.value.length - 1]?.id, async () => {
  await nextTick()
  atBottom = true
  if (log.value) log.value.scrollTop = log.value.scrollHeight
  read()
}, { immediate: true })
onMounted(() => { window.addEventListener('focus', read); document.addEventListener('visibilitychange', read) })
onUnmounted(() => { window.removeEventListener('focus', read); document.removeEventListener('visibilitychange', read) })
async function action(run: () => Promise<NwtResult>): Promise<boolean> {
  notice.value = ''
  try {
    const result = await run()
    if (result !== 'ok') notice.value = nwtErrors[result]
    return result === 'ok' || result === 'partial-group'
  } catch { notice.value = nwtErrors.network; return false }
}
async function send(): Promise<void> {
  const text = draft.value
  if (busy.value || !available.value || !text.trim()) return
  busy.value = true
  if (await action(() => api.sendNwt(key.value, text)) && draft.value === text) draft.value = ''
  busy.value = false
}
function onKey(event: KeyboardEvent): void {
  if (isImeCompositionKey(event, composing.value) || event.key !== 'Enter' || event.shiftKey || event.altKey) return
  if ((props.sendKey === 'ctrlEnter') !== (event.ctrlKey || event.metaKey)) return
  event.preventDefault()
  void send()
}
</script>
<template>
  <section class="nwt-chat" :aria-label="tr('兼容会话')">
    <header>
      <AvatarMark class="avatar" :name="peer.name" :avatar="-1" :presence="peer.online ? 'online' : 'offline'" />
      <div><div class="title"><h2>{{ peer.name }}</h2><span class="badge">{{ group ? tr('内网通群') : direct?.client === 'nwt' ? tr('内网通') : direct?.client === 'unknown' ? tr('手动地址') : 'IP Messenger' }}</span></div>
        <small>{{ peer.online ? tr('在线') : tr('离线') }} · {{ group ? group.members.map(m => m.name || m.id).join('、') : direct?.ip }}</small></div>
    </header>
    <div ref="log" class="log" role="log" @scroll.passive="onScroll" :aria-label="tr('兼容会话')">
      <article v-for="m in bubbles" :key="m.id" :class="{ own: m.state !== 'received' }">
        <small>{{ new Date(m.at).toLocaleTimeString() }} · {{ group && m.sender ? m.sender : tr(states[m.state]) }}</small>
        <NwtInlineImage v-if="m.imageKey" :image-key="m.imageKey" @loaded="onImageLoaded(m.imageReadId)" />
        <p v-else-if="m.loadingImage" role="status">{{ tr('正在加载图片') }}</p>
        <p v-else-if="m.imageError">{{ tr(m.imageError) }}<template v-if="m.imagePort"> (TCP {{ m.imagePort }})</template>
          <NButton v-if="m.retryKey" size="tiny" :disabled="!available" @click="action(() => api.retryNwtImage(m.retryKey!))">{{ tr('重新接收图片') }}</NButton>
        </p>
        <details v-else-if="m.notice && m.text"><summary>{{ tr(nwtNoticeText[m.notice]) }}</summary><p>{{ m.text }}</p></details>
        <p v-else-if="m.notice">{{ tr(nwtNoticeText[m.notice]) }}</p>
        <p v-else-if="m.text"><template v-for="(part, i) in splitNwtEmojiText(m.text)" :key="i"><CompatEmoji v-if="part.emoji" :emoji="part.text" /><template v-else>{{ part.text }}</template></template></p>
        <div v-if="m.file" class="file">
          <strong>{{ m.file.name }}</strong><small>{{ formatBytes(m.file.size) }}</small>
          <NButton v-if="m.state === 'received' && ['offered', 'failed', 'saving'].includes(m.file.state)" size="small"
            :disabled="!available || m.file.state === 'saving'" @click="action(() => api.saveNwtFile(m.id))">
            {{ tr(m.file.state === 'failed' ? '重新接收文件' : fileStates[m.file.state]) }}
          </NButton>
          <small v-else>{{ tr(fileStates[m.file.state]) }}</small>
          <NButton v-if="m.file.state === 'waiting' && direct?.client === 'nwt'" size="small" :disabled="!view.running"
            @click="action(() => api.cancelNwtFile(m.id))">{{ tr('取消发送') }}</NButton>
          <NButton v-if="m.state === 'received' && ['offered', 'failed'].includes(m.file.state)" size="small"
            :disabled="!available" @click="action(() => api.declineNwtFile(m.id))">{{ tr('拒收本次附件') }}</NButton>
        </div>
      </article>
    </div>
    <div v-if="direct?.nativeOnly" class="composer" role="status">{{ tr(nwtErrors['native-only']) }}</div>
    <div v-else-if="waitingForMember" class="composer" role="status">
      {{ tr(group?.pendingInvitations ? '群邀请已发出，等待对方接受。' : '群内尚无其他成员。') }}
    </div>
    <div v-else-if="group && group.state !== 'joined'" class="composer">
      <p>{{ tr(group.state === 'invited' ? '收到内网通群邀请' : '等待群主同步成员名单') }}</p>
      <template v-if="group.state === 'invited'">
        <NButton :disabled="busy || !peer.online" @click="answer(true)">{{ tr('接受邀请') }}</NButton>
        <NButton :disabled="busy || !peer.online" @click="answer(false)">{{ tr('拒绝邀请') }}</NButton>
      </template>
      <small v-if="notice" role="status">{{ tr(notice) }}</small>
    </div>
    <div v-else class="composer">
      <div v-if="fileCap || nudgeCap || view.mode === 'native'" class="tools" role="toolbar" :aria-label="tr('兼容会话')">
        <button v-if="view.mode === 'native' && (group || direct?.uid)" type="button" :aria-label="tr('内网通表情')" :title="tr('内网通表情')" :aria-expanded="showFaces" :disabled="!available" @click="showFaces = !showFaces">
          <PantryIcon name="smile" size="action" /></button>
        <button v-if="fileCap" type="button" :aria-label="tr('发送文件')" :title="tr('发送文件')" :disabled="!available"
          @click="action(() => api.offerNwtFile(key))"><PantryIcon name="file" size="action" /></button>
        <button v-if="imageCap" type="button" :aria-label="tr(imageAction)" :title="tr(imageAction)" :disabled="!available"
          @click="action(() => api.offerNwtFile(key, 'image'))"><PantryIcon name="image" size="action" /></button>
        <button v-if="nudgeCap" type="button" :aria-label="tr('发送窗口震动')" :title="tr('发送窗口震动')" :disabled="!available"
          @click="action(() => api.nudgeNwt(key))"><PantryIcon name="nudge" size="action" /></button>
      </div>
      <div v-if="showFaces && available" class="tools" :aria-label="tr('内网通表情')">
        <button v-for="face in faces" :key="face" type="button" :aria-label="face" @click="draft += face; showFaces = false"><CompatEmoji :emoji="face" /></button>
      </div>
      <p v-if="group?.offlineMembers">{{ tr(group.online ? '部分群成员离线' : '其他群成员均离线') }}</p>
      <NInput v-model:value="draft" type="textarea" :autosize="{ minRows: 2, maxRows: 5 }"
        :disabled="!available" :aria-label="tr('输入消息')" :placeholder="tr('输入消息')" @compositionstart="composing = true" @compositionend="composing = false" @keydown="onKey" />
      <footer><small v-if="notice" role="status">{{ tr(notice) }}</small>
        <NButton type="primary" :disabled="!available || busy || !draft.trim()" @click="send">{{ tr('发送') }}</NButton>
      </footer>
    </div>
  </section>
</template>
<style scoped>
.nwt-chat { display: flex; flex-direction: column; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; }
header, .composer { padding: 14px 20px; }
header { display: flex; align-items: center; gap: 10px; border-bottom: 1px solid var(--line); }
.avatar { width: 38px; height: 38px; }
.title, .tools, .file, footer { display: flex; align-items: center; gap: 8px; }
h2 { margin: 0; font-size: 17px; overflow-wrap: anywhere; }
.badge { color: var(--primary); font-size: 11px; padding: 0 5px; border: 1px solid var(--line); border-radius: 4px; }
small { color: var(--text-2); font-size: 12px; }
.log { display: flex; flex: 1; min-height: 0; flex-direction: column; gap: 12px; overflow: auto; padding: 16px 20px; }
article { align-self: flex-start; max-width: 85%; } article.own { align-self: flex-end; text-align: end; }
article > small { display: block; }
article p, .file { margin: 4px 0 0; padding: 9px 12px; border: 1px solid var(--line); border-radius: 8px; white-space: pre-wrap; overflow-wrap: anywhere; text-align: start; }
.file { flex-wrap: wrap; } .own p, .own .file { background: var(--bubble-out, var(--hover)); }
.composer { border-top: 1px solid var(--line); }
.tools { margin-bottom: 8px; } .tools button { display: grid; place-items: center; width: 33px; height: 32px; border: 0; border-radius: 4px; background: transparent; color: var(--text); cursor: pointer; }
.tools button:hover { background: var(--hover); } .tools button:disabled { opacity: .45; cursor: default; }
footer { justify-content: flex-end; margin-top: 8px; } [role=status] { margin-inline-end: auto; color: var(--danger); }
</style>
