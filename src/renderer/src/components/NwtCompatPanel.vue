<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NInput, NSelect, NSwitch } from 'naive-ui'
import type { NwtMode, NwtResult, NwtView } from '../../../shared/nwt'
import { nwtErrors } from '../utils/nwt-feedback'
import { tr } from '../utils/i18n'

const api = window.pantry
const props = defineProps<{ view: NwtView }>()
const emit = defineEmits<{ changed: [] }>()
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
</script>
<template>
  <section class="nwt-pane" aria-labelledby="nwt-title">
    <header><h2 id="nwt-title">{{ tr('内网通兼容') }}</h2>
      <NSwitch :value="view.running" :disabled="busy" :aria-label="tr('开启内网通兼容模式')"
        @update:value="v => update(() => api.setNwtEnabled(v))" />
    </header>
    <label v-if="view.nativeAvailable">{{ tr('互通协议') }}
      <NSelect :value="view.mode" :disabled="busy" :aria-label="tr('互通协议')"
        :options="[{ label: tr('内网通原生协议'), value: 'native' }, { label: tr('飞鸽/飞秋互通'), value: 'ipmsg' }]"
        @update:value="(v: NwtMode) => update(() => api.setNwtMode(v))" />
    </label>
    <p>{{ view.running ? tr('在本机网段自动发现，当前在线 {0} 人。', { 0: online }) : tr('兼容模式已关闭') }}</p>
    <p v-if="view.error && view.mode === 'native'" role="alert">{{ tr(view.error === 'port-busy' ? '内网通原生端口已被占用（UDP 9011/9012）。' : '内网通原生会话启动失败。') }}</p>
    <p v-else-if="view.error === 'port-busy'" role="alert">{{ tr('UDP 2425 已被占用。请在两台电脑上分别运行茶话间和内网通，再开启兼容模式。') }}</p>
    <p v-else-if="view.error" role="alert">{{ tr('无法监听 UDP 2425。') }}</p>
    <p v-if="view.groupStorageError" role="alert">{{ tr('群成员记录未能写入磁盘，重启后可能需要再次接受邀请。') }}</p>
    <p v-if="view.nativeDiscoveryError" role="status">{{ tr('UDP 9011 原生发现暂不可用，飞鸽/飞秋互通仍在运行。') }}</p>
    <NButton :disabled="busy || !view.running" @click="update(() => api.refreshNwt())">{{ tr('刷新') }}</NButton>
    <details v-if="view.mode === 'native' && view.running" class="create-group">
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
    <p v-if="notice" role="status">{{ tr(notice) }}</p>
  </section>
</template>
<style scoped>
.nwt-pane { box-sizing: border-box; width: 100%; height: 100%; overflow: auto; padding: 24px; color: var(--text); }
header, form, .target { display: flex; align-items: center; gap: 10px; }
header, .target { justify-content: space-between; }
h2 { margin: 0; font-size: 19px; } h3 { margin: 28px 0 0; font-size: 15px; }
p { color: var(--text-2); } [role=alert], [role=status] { color: var(--danger); }
.target { margin-top: 10px; }
.create-group { margin-top: 18px; } summary { cursor: pointer; font-weight: 600; }
.create-group form { flex-direction: column; align-items: flex-start; margin-top: 10px; }
.create-group fieldset { display: grid; gap: 4px; width: 100%; max-height: 160px; overflow: auto; box-sizing: border-box; border: 1px solid var(--line); }
.create-group [role=status] { color: var(--text-2); }
</style>
