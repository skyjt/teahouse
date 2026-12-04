<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { NButton, NInput } from 'naive-ui'
import { nwtCapabilities as caps, nwtNoticeText, type NwtMessage, type NwtPeer, type NwtView, type NwtResult } from '../../../shared/nwt'
import { tr } from '../utils/i18n'
import { nwtErrors } from '../utils/nwt-feedback'
import { formatBytes } from '../utils/format'
import { isImeCompositionKey } from '../utils/ime'
import AvatarMark from './AvatarMark.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ peer: NwtPeer; view: NwtView; sendKey?: 'enter' | 'ctrlEnter' }>()
const api = window.pantry
const emit = defineEmits<{ read: [ip: string] }>()
const draft = ref('')
const composing = ref(false)
const notice = ref('')
const busy = ref(false)
const log = ref<HTMLElement | null>(null)
const messages = computed(() => props.view.messages.filter(m => m.ip === props.peer.ip))
const available = computed(() => props.view.running && props.peer.online && !props.peer.nativeOnly)
const states: Record<NwtMessage['state'], string> = {
  received: '对方发来', pending: '等待回执', acknowledged: '对端已回执', unconfirmed: '未收到回执', failed: '发送失败'
}
const fileStates = { offered: '另存为…', saving: '正在接收', saved: '文件已保存', failed: '文件传输失败',
  waiting: '等待对端领取', served: '文件数据已发出', expired: '领取已过期', declining: '正在拒收', declined: '已拒收', cancelled: '已取消发送' } as const
function read(): void {
  if (document.visibilityState === 'visible' && document.hasFocus()) emit('read', props.peer.ip)
}
watch(() => messages.value[messages.value.length - 1]?.id, async () => {
  await nextTick()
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
    return result === 'ok'
  } catch { notice.value = nwtErrors.network; return false }
}
async function send(): Promise<void> {
  const text = draft.value
  if (busy.value || !available.value || !text.trim()) return
  busy.value = true
  if (await action(() => api.sendNwt(props.peer.ip, text)) && draft.value === text) draft.value = ''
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
      <div><div class="title"><h2>{{ peer.name }}</h2><span class="badge">{{ peer.client === 'nwt' ? tr('内网通') : 'IP Messenger' }}</span></div>
        <small>{{ peer.online ? tr('在线') : tr('离线') }} · {{ peer.ip }}</small></div>
    </header>
    <div ref="log" class="log" role="log" :aria-label="tr('兼容会话')">
      <article v-for="m in messages" :key="m.id" :class="{ own: m.state !== 'received' }">
        <small>{{ new Date(m.at).toLocaleTimeString() }} · {{ tr(states[m.state]) }}</small>
        <details v-if="m.notice && m.text"><summary>{{ tr(nwtNoticeText[m.notice]) }}</summary><p>{{ m.text }}</p></details>
        <p v-else-if="m.notice">{{ tr(nwtNoticeText[m.notice]) }}</p>
        <p v-else-if="m.text">{{ m.text }}</p>
        <div v-if="m.file" class="file">
          <strong>{{ m.file.name }}</strong><small>{{ formatBytes(m.file.size) }}</small>
          <NButton v-if="m.state === 'received' && ['offered', 'failed', 'saving'].includes(m.file.state)" size="small"
            :disabled="!available || m.file.state === 'saving'" @click="action(() => api.saveNwtFile(m.id))">
            {{ tr(m.file.state === 'failed' ? '重新接收文件' : fileStates[m.file.state]) }}
          </NButton>
          <small v-else>{{ tr(fileStates[m.file.state]) }}</small>
          <NButton v-if="m.file.state === 'waiting' && peer.client === 'nwt'" size="small" :disabled="!view.running"
            @click="action(() => api.cancelNwtFile(m.id))">{{ tr('取消发送') }}</NButton>
          <NButton v-if="m.state === 'received' && ['offered', 'failed'].includes(m.file.state)" size="small"
            :disabled="!available" @click="action(() => api.declineNwtFile(m.id))">{{ tr('拒收本次附件') }}</NButton>
        </div>
      </article>
    </div>
    <div v-if="peer.nativeOnly" class="composer" role="status">{{ tr(nwtErrors['native-only']) }}</div>
    <div v-else class="composer">
      <div class="tools" role="toolbar" :aria-label="tr('兼容会话')">
        <button v-if="caps.file" type="button" :aria-label="tr('发送文件')" :title="tr('发送文件')" :disabled="!available"
          @click="action(() => api.offerNwtFile(peer.ip))"><PantryIcon name="file" size="action" /></button>
        <button v-if="caps.imageAttachment" type="button" :aria-label="tr('发送图片附件')" :title="tr('发送图片附件')" :disabled="!available"
          @click="action(() => api.offerNwtFile(peer.ip, 'image'))"><PantryIcon name="image" size="action" /></button>
      </div>
      <NInput v-if="caps.text" v-model:value="draft" type="textarea" :autosize="{ minRows: 2, maxRows: 5 }"
        :disabled="!available" :aria-label="tr('输入消息')" :placeholder="tr('输入消息')" @compositionstart="composing = true" @compositionend="composing = false" @keydown="onKey" />
      <footer><small v-if="notice" role="status">{{ tr(notice) }}</small>
        <NButton type="primary" :disabled="!available || busy || !draft.trim()" @click="send">{{ tr('发送') }}</NButton>
      </footer>
    </div>
  </section>
</template>
<style scoped>
.nwt-chat { display: flex; flex-direction: column; width: 100%; height: 100%; min-width: 0; }
header, .composer { padding: 14px 20px; }
header { display: flex; align-items: center; gap: 10px; border-bottom: 1px solid var(--line); }
.avatar { width: 38px; height: 38px; }
.title, .tools, .file, footer { display: flex; align-items: center; gap: 8px; }
h2 { margin: 0; font-size: 17px; overflow-wrap: anywhere; }
.badge { color: var(--primary); font-size: 11px; padding: 0 5px; border: 1px solid var(--line); border-radius: 4px; }
small { color: var(--text-2); font-size: 12px; }
.log { display: flex; flex: 1; min-height: 0; flex-direction: column; gap: 12px; overflow: auto; padding: 16px 20px; }
article { align-self: flex-start; max-width: 85%; } article.own { align-self: flex-end; text-align: end; }
article p, .file { margin: 4px 0 0; padding: 9px 12px; border: 1px solid var(--line); border-radius: 8px; white-space: pre-wrap; overflow-wrap: anywhere; text-align: start; }
.file { flex-wrap: wrap; } .own p, .own .file { background: var(--bubble-out, var(--hover)); }
.composer { border-top: 1px solid var(--line); }
.tools { margin-bottom: 8px; } .tools button { display: grid; place-items: center; width: 33px; height: 32px; border: 0; border-radius: 4px; background: transparent; color: var(--text); cursor: pointer; }
.tools button:hover { background: var(--hover); } .tools button:disabled { opacity: .45; cursor: default; }
footer { justify-content: flex-end; margin-top: 8px; } [role=status] { margin-inline-end: auto; color: var(--danger); }
</style>
