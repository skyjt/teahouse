<script setup lang="ts">
import mark from '../assets/brand/nwt-mark.svg'
import { computed, ref } from 'vue'
import { NButton, NInput } from 'naive-ui'
import type { NwtResult, NwtView } from '../../../shared/nwt'
import { nwtErrors } from '../utils/nwt-feedback'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

const api = window.pantry
const props = defineProps<{ view: NwtView; canScanRanges: boolean }>()
const emit = defineEmits<{ changed: []; findNew: []; create: [] }>()
const address = ref('')
const busy = ref(false)
const notice = ref('')
const online = computed(() => props.view.peers.filter(peer => peer.online).length)
const pending = computed(() => props.view.peers.filter(peer => peer.profilePending).length)
async function update(run: () => Promise<NwtResult | void>): Promise<boolean> {
  if (busy.value) return false
  busy.value = true
  notice.value = ''
  try {
    const result = await run()
    if (result && result !== 'ok') notice.value = nwtErrors[result]
    emit('changed')
    return !result || result === 'ok'
  } catch { notice.value = nwtErrors.network; return false }
  finally { busy.value = false }
}
async function refresh(): Promise<void> {
  if (await update(() => api.refreshNwt())) notice.value = '已安排复查在线状态。'
}
async function add(): Promise<void> {
  if (await update(() => api.setNwtTarget(address.value.trim(), true))) address.value = ''
}
function openNetworkSettings(): void { void api.openSettings('network') }
</script>
<template>
  <section class="nwt-pane" :aria-label="tr('内网通联系人')">
    <div class="panel-body">
      <header class="nwt-head">
        <img :src="mark" width="36" height="36" draggable="false" alt="" />
        <h2 class="pane-title">{{ tr('内网通联系人') }}</h2>
        <button type="button" class="settings-link" @click="openNetworkSettings"><PantryIcon name="settings" :size="16" />{{ tr('网络设置') }}</button>
      </header>
      <template v-if="view.running">
        <section class="card">
          <h3>{{ tr('联系人发现') }}</h3>
          <div class="status-line"><span class="number">{{ tr('{0} 人在线', { 0: online }) }}</span>
            <span v-if="pending">{{ tr('{0} 人等待资料', { 0: pending }) }}</span>
          </div>
          <p>{{ tr(view.mode === 'native' ? '已保存的联系人会先显示。在线状态在后台更新，你可以直接打开聊天。' : '同网段自动发现。') }}</p>
          <div class="actions">
            <NButton :disabled="busy" @click="refresh"><template #icon><PantryIcon name="refresh" :size="16" /></template>{{ tr('刷新在线状态') }}</NButton>
            <NButton v-if="canScanRanges" @click="emit('findNew')"><template #icon><PantryIcon name="search" :size="16" /></template>{{ tr('查找新联系人') }}</NButton>
            <NButton v-if="view.mode === 'native'" type="primary" @click="emit('create')"><template #icon><PantryIcon name="users" :size="17" /></template>{{ tr('新建内网通群') }}</NButton>
          </div>
        </section>
        <p v-if="view.mode === 'native' && view.groupStorageError" role="alert">{{ tr('群成员记录未能写入磁盘，重启后可能需要再次接受邀请。') }}</p>
        <p v-if="view.mode === 'ipmsg' && view.nativeDiscoveryError" role="status">{{ tr('UDP 9011 原生发现暂不可用，飞鸽/飞秋互通仍在运行。') }}</p>
        <section class="card">
          <h3><label for="nwt-address">{{ tr('手动地址') }}</label></h3>
          <p>{{ tr('跨网段或网络禁止广播时，可以添加对方的 IPv4 地址。') }}</p>
          <form @submit.prevent="add">
            <NInput v-model:value="address" :input-props="{ id: 'nwt-address' }" :placeholder="tr('内网通电脑的 IPv4 地址')" />
            <NButton attr-type="submit" :disabled="busy || !address.trim()">{{ tr('添加') }}</NButton>
          </form>
          <ul v-if="view.targets.length" class="targets"><li v-for="ip in view.targets" :key="ip">
            <span>{{ ip }}</span><NButton size="small" quaternary :disabled="busy" :aria-label="tr('移除 {0}', { 0: ip })" @click="update(() => api.setNwtTarget(ip, false))">{{ tr('移除') }}</NButton>
          </li></ul>
        </section>
      </template>
      <p v-else>{{ tr('内网通兼容已关闭。可在「设置 → 网络」中开启。') }}</p>
      <p v-if="notice" :role="notice === '已安排复查在线状态。' ? 'status' : 'alert'">{{ tr(notice) }}</p>
    </div>
  </section>
</template>
<style scoped>
.nwt-pane { width: 100%; height: 100%; overflow: auto; color: var(--text-1); padding: 40px clamp(12px, 3vw, 32px) 24px; }
.main-window.linux .nwt-pane { padding-top: 56px; }
.panel-body { max-width: 620px; margin-inline: auto; }
.nwt-head, .settings-link, form, .targets li, .actions, .status-line { display: flex; align-items: center; gap: 8px; }
.nwt-head { gap: 10px; margin-bottom: 18px; flex-wrap: wrap; }
h3 { margin: 0; font-size: 15px; }
.settings-link { margin-inline-start: auto; border: 0; background: transparent; color: var(--primary-hover); padding: 5px 2px; cursor: pointer; font: inherit; }
.settings-link:hover { text-decoration: underline; }
.settings-link:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.card { margin: 12px 0; padding: 16px 18px; background: var(--bg-window); border: 1px solid var(--line); border-radius: var(--radius-panel); }
p, .status-line { font-size: 13px; color: var(--text-2); }
p { margin: 6px 0 12px; }
.status-line { flex-wrap: wrap; margin: 8px 0 2px; gap: 12px; font-variant-numeric: tabular-nums; }
.number { font-weight: 600; color: var(--text-1); }
.actions { flex-wrap: wrap; }
.targets { list-style: none; padding: 0; margin: 12px 0 0; border-top: 1px solid var(--line); }
.targets li { justify-content: space-between; padding-top: 6px; font-variant-numeric: tabular-nums; }
[role=alert] { color: var(--danger); }
</style>
