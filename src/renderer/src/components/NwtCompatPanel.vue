<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { NButton, NInput, NSelect, NSwitch } from 'naive-ui'
import type { NwtMessage, NwtResult, NwtView } from '../../../shared/nwt'
import { tr } from '../utils/i18n'
import { formatBytes } from '../utils/format'

const api = window.pantry
const view = ref<NwtView | null>(null)
const selected = ref('')
const address = ref('')
const draft = ref('')
const notice = ref('')
const busy = ref(false)
const log = ref<HTMLElement | null>(null)
let stop: (() => void) | undefined
let generation = 0
const errors: Record<Exclude<NwtResult, 'ok'>, string> = {
  'file-port-busy': '发送附件需要使用 TCP 2425，该端口已被占用。',
  'file-unavailable': '无法读取或发送所选文件。', 'offer-limit': '等待领取的附件已达上限，请稍后再试。',
  'invalid-target': '请输入对端电脑的单播 IPv4 地址。', 'too-many': '最多可添加 32 个测试地址。',
  disabled: '请先开启兼容模式。', 'invalid-text': '请输入 1 至 4096 字节的文字。',
  encoding: '对端使用 GBK。请移除无法编码的字符后再发送。', network: '网络操作失败，请检查监听状态和对端地址。'
}
const states: Record<NwtMessage['state'], string> = {
  received: '对方发来', pending: '等待回执', acknowledged: '对端已回执', unconfirmed: '未收到回执', failed: '发送失败'
}
const sentFiles = { waiting: '等待对端领取', served: '文件数据已发出', expired: '领取已过期', failed: '文件传输失败' } as const
function sentFileLabel(state: NonNullable<NwtMessage['file']>['state']): string {
  return state in sentFiles ? sentFiles[state as keyof typeof sentFiles] : ''
}
const peers = computed(() => (view.value?.targets ?? []).map(ip => {
  const p = view.value?.peers.find(peer => peer.ip === ip)
  return { value: ip, label: `${p?.name && p.name !== ip ? p.name + ' · ' : ''}${ip} · ${p?.online ? tr('在线') : tr('未发现')}` }
}))
const peer = computed(() => view.value?.peers.find(p => p.ip === selected.value))
const messages = computed(() => (view.value?.messages ?? []).filter(m => m.ip === selected.value))

async function reload(): Promise<void> {
  const gen = ++generation
  try {
    const next = await api.getNwt()
    if (gen !== generation) return
    view.value = next
    if (!next.targets.includes(selected.value)) selected.value = next.targets[0] || ''
  } catch { if (gen === generation) notice.value = errors.network }
}
onMounted(() => { stop = api.onNwtChanged(() => { void reload() }); void reload() })
onUnmounted(() => { generation++; stop?.() })
watch(selected, () => { draft.value = ''; notice.value = '' })
watch(() => messages.value[messages.value.length - 1]?.id, async () => {
  await nextTick()
  if (log.value) log.value.scrollTop = log.value.scrollHeight
})
async function action(run: () => Promise<NwtResult | void>): Promise<boolean> {
  if (busy.value) return false
  busy.value = true
  notice.value = ''
  try {
    const result = await run()
    if (result && result !== 'ok') notice.value = errors[result]
    await reload()
    return !result || result === 'ok'
  } catch { notice.value = errors.network; return false }
  finally { busy.value = false }
}
async function add(): Promise<void> {
  const ip = address.value.trim()
  if (ip && await action(() => api.setNwtTarget(ip, true))) { selected.value = ip; address.value = '' }
}
async function save(id: string): Promise<void> {
  try { const result = await api.saveNwtFile(id); if (result !== 'ok') notice.value = errors[result] }
  catch { notice.value = errors.network }
  await reload()
}
async function send(): Promise<void> {
  const text = draft.value
  const ip = selected.value
  if (await action(() => api.sendNwt(ip, text)) && ip === selected.value && draft.value === text) draft.value = ''
}
function composerKey(event: KeyboardEvent): void {
  if (!event.isComposing && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void send() }
}
</script>

<template>
  <section class="nwt-pane" aria-labelledby="nwt-title">
    <header><h2 id="nwt-title">{{ tr('内网通兼容测试') }}</h2>
      <NSwitch :value="!!view?.running" :disabled="!view || busy" :aria-label="tr('开启内网通兼容模式')"
        @update:value="v => action(() => api.setNwtEnabled(v))" />
    </header>
    <p class="muted">{{ view?.running ? tr('正在监听 UDP 2425') : tr('兼容模式已关闭') }}</p>
    <p v-if="view?.error === 'port-busy'" class="error" role="alert">{{ tr('UDP 2425 已被占用。请在两台电脑上分别运行茶话间和内网通，再开启兼容模式。') }}</p>
    <p v-else-if="view?.error" class="error" role="alert">{{ tr('无法监听 UDP 2425。') }}</p>
    <form class="row" @submit.prevent="add">
      <NInput v-model:value="address" :placeholder="tr('内网通电脑的 IPv4 地址')" :aria-label="tr('内网通电脑的 IPv4 地址')" />
      <NButton attr-type="submit" :disabled="busy || !address.trim()">{{ tr('添加') }}</NButton>
    </form>
    <div v-if="peers.length" class="row">
      <NSelect v-model:value="selected" :options="peers" :aria-label="tr('兼容联系人')" />
      <NButton :disabled="busy || !view?.running" @click="action(() => api.refreshNwt())">{{ tr('刷新') }}</NButton>
      <NButton :disabled="busy" @click="action(() => api.setNwtTarget(selected, false))">{{ tr('移除') }}</NButton>
    </div>
    <p v-if="peer?.group" class="muted">{{ tr('分组：{0}', { 0: peer.group }) }}</p>
    <p v-if="notice" role="status" class="error">{{ tr(notice) }}</p>
    <div v-if="selected" ref="log" class="messages" role="log" :aria-label="tr('兼容会话')">
      <article v-for="m in messages" :key="m.id" :class="{ incoming: m.state === 'received' }">
        <small>{{ new Date(m.at).toLocaleTimeString() }} · {{ tr(states[m.state]) }}</small><p v-if="m.text">{{ m.text }}</p>
        <template v-if="m.file">
          <p>{{ m.file.name }} · {{ formatBytes(m.file.size) }}</p>
          <small v-if="m.state !== 'received'">{{ tr(sentFileLabel(m.file.state)) }}</small>
          <small v-else-if="m.file.state === 'saved'">{{ tr('文件已保存') }}</small>
          <NButton v-else size="small" :loading="m.file.state === 'saving'" :disabled="busy || !view?.running" @click="save(m.id)">
            {{ m.file.state === 'failed' ? tr('重新接收文件') : tr('另存为…') }}
          </NButton>
        </template>
      </article>
      <p v-if="!messages.length" class="muted">{{ tr('本次测试还没有消息。') }}</p>
    </div>
    <template v-if="selected">
      <NInput v-model:value="draft" type="textarea" :autosize="{ minRows: 2, maxRows: 5 }" :disabled="!view?.running"
        :placeholder="tr('输入测试文字')" :aria-label="tr('输入测试文字')" @keydown="composerKey" />
      <footer><small class="muted">{{ tr('测试消息仅在本次运行中保留。') }}</small>
        <NButton :disabled="busy || !view?.running" @click="action(() => api.offerNwtFile(selected))">{{ tr('发送文件或图片') }}</NButton>
        <NButton type="primary" :disabled="busy || !view?.running || !draft.trim()" @click="send">{{ tr('发送') }}</NButton>
      </footer>
    </template>
  </section>
</template>

<style scoped>
.nwt-pane { box-sizing: border-box; display: flex; flex-direction: column; gap: 12px; width: 100%; height: 100%; padding: 22px; overflow-y: auto; text-align: start; }
header, footer, .row { display: flex; align-items: center; gap: 8px; }
header, footer { justify-content: space-between; }
h2, p { margin: 0; }
h2 { font-size: 19px; }
.muted, small { color: var(--text-2); }
.error { color: var(--danger); }
.messages { flex: 1 1 180px; min-height: 90px; overflow: auto; border-block: 1px solid var(--line); padding: 12px 0; }
article { padding: 5px 9px; border-inline-start: 3px solid var(--primary); margin: 5px 0; }
article.incoming { border-color: var(--offline); }
article p { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
