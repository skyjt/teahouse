<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NInput } from 'naive-ui'
import type { NwtResult, NwtView } from '../../../shared/nwt'
import { nwtErrors } from '../utils/nwt-feedback'
import { tr } from '../utils/i18n'

const api = window.pantry
const props = defineProps<{ view: NwtView }>()
const emit = defineEmits<{ changed: []; refreshRanges: [] }>()
const address = ref('')
const busy = ref(false)
const notice = ref('')
const groupName = ref('')
const invitees = ref<string[]>([])
const invitationSent = ref(false)
const online = computed(() => props.view.peers.filter(peer => peer.online).length)
const candidates = computed(() => props.view.peers.filter(peer => peer.online && peer.supportsGroup && peer.uid))
async function update(run: () => Promise<NwtResult | void>): Promise<boolean> {
  if (busy.value) return false
  busy.value = true
  notice.value = ''
  invitationSent.value = false
  try {
    const result = await run()
    if (result && result !== 'ok') notice.value = nwtErrors[result]
    emit('changed')
    return !result || result === 'ok'
  } catch { notice.value = nwtErrors.network; return false }
  finally { busy.value = false }
}
async function refresh(): Promise<void> {
  if (await update(() => api.refreshNwt())) emit('refreshRanges')
}
async function add(): Promise<void> {
  if (await update(() => api.setNwtTarget(address.value.trim(), true))) address.value = ''
}
async function createGroup(): Promise<void> {
  if (await update(() => api.createNwtGroup(groupName.value.trim(), [...invitees.value]))) {
    groupName.value = ''
    invitees.value = []
    invitationSent.value = true
  }
}
function openNetworkSettings(): void {
  void api.openSettings('network')
}
</script>
<template>
  <section class="nwt-pane" :aria-label="tr('内网通联系人')">
    <header class="nwt-head">
      <div>
        <h2>{{ tr('内网通联系人') }}</h2>
        <p v-if="view.running">{{ tr('同网段自动发现，当前在线 {0} 人。点「刷新」可查找已保存网段的联系人。', { 0: online }) }}</p>
        <p v-else>{{ tr('内网通兼容已关闭。可在「设置 → 网络」中开启。') }}</p>
      </div>
      <button type="button" class="settings-link" @click="openNetworkSettings">{{ tr('网络设置') }}</button>
    </header>
    <template v-if="view.running">
      <p v-if="view.mode === 'native' && view.groupStorageError" role="alert">{{ tr('群成员记录未能写入磁盘，重启后可能需要再次接受邀请。') }}</p>
      <p v-if="view.mode === 'ipmsg' && view.nativeDiscoveryError" role="status">{{ tr('UDP 9011 原生发现暂不可用，飞鸽/飞秋互通仍在运行。') }}</p>
      <NButton :disabled="busy" @click="refresh">{{ tr('刷新') }}</NButton>
      <details v-if="view.mode === 'native'" class="create-group">
        <summary>{{ tr('新建内网通群') }}</summary>
        <form @submit.prevent="createGroup">
          <NInput v-model:value="groupName" :maxlength="64" :aria-label="tr('群名称')" :placeholder="tr('群名称')" />
          <fieldset v-if="candidates.length"><legend>{{ tr('邀请联系人') }}</legend>
            <label v-for="p in candidates" :key="p.uid">
              <input v-model="invitees" type="checkbox" :value="p.uid" /> {{ p.name }}
            </label>
          </fieldset>
          <p v-else>{{ tr('等待支持群聊的内网通联系人上线。') }}</p>
          <NButton attr-type="submit" :disabled="busy || !groupName.trim() || !invitees.length || invitees.length > 32">{{ tr('发送群邀请') }}</NButton>
          <small v-if="invitationSent" role="status">{{ tr('群邀请已发出，可在最近会话中打开。') }}</small>
        </form>
      </details>
      <h3>{{ tr('手动地址') }}</h3>
      <p>{{ tr('跨网段或网络禁止广播时，可以添加对方的 IPv4 地址。') }}</p>
      <form @submit.prevent="add">
        <NInput v-model:value="address" :placeholder="tr('内网通电脑的 IPv4 地址')" :aria-label="tr('内网通电脑的 IPv4 地址')" />
        <NButton attr-type="submit" :disabled="busy || !address.trim()">{{ tr('添加') }}</NButton>
      </form>
      <div v-for="ip in view.targets" :key="ip" class="target"><span>{{ ip }}</span>
        <NButton size="small" :disabled="busy" @click="update(() => api.setNwtTarget(ip, false))">{{ tr('移除') }}</NButton>
      </div>
    </template>
    <p v-if="notice" role="status">{{ tr(notice) }}</p>
  </section>
</template>
<style scoped>
.nwt-pane { width: 100%; height: 100%; overflow: auto; padding: 40px 24px 24px; color: var(--text-1); }
.nwt-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
h2 { margin: 0; font-size: 20px; }
h3 { margin: 28px 0 0; font-size: 15px; }
form, .target { display: flex; align-items: center; gap: 10px; }
.target { justify-content: space-between; margin-top: 10px; }
.settings-link { flex: none; border: 0; background: transparent; color: var(--primary); padding: 4px 2px; cursor: pointer; font: inherit; }
.settings-link:hover { text-decoration: underline; }
.settings-link:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
p { color: var(--text-2); } [role=alert], [role=status] { color: var(--danger); }
.create-group { margin-top: 18px; } summary { cursor: pointer; font-weight: 600; }
.create-group form { flex-direction: column; align-items: flex-start; margin-top: 10px; }
.create-group fieldset { display: grid; gap: 4px; width: 100%; max-height: 160px; overflow: auto; border: 1px solid var(--line); }
.create-group [role=status] { color: var(--text-2); }
</style>
