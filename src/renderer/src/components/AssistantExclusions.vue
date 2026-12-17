<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { NButton, NInput } from 'naive-ui'
import type { GroupView, PeerView } from '../../../shared/ipc'
import { nwtCaptureId } from '../../../shared/nwt'
import { matchesPerson } from '../../../shared/person-search'
import { contactIdentities } from '../utils/contact-identity'
import { tr } from '../utils/i18n'
import { useContactBatch } from '../utils/use-contact-batch'
import AvatarMark from './AvatarMark.vue'
import GroupAvatar from './GroupAvatar.vue'
import MoreContacts from './MoreContacts.vue'

const props = defineProps<{ excluded: string[]; saving: boolean }>()
const emit = defineEmits<{ save: [excluded: string[]]; cancel: [] }>()
const draft = ref([...props.excluded])
const query = ref('')
const state = ref<'loading' | 'ready' | 'failed'>('loading')
const items = shallowRef<Array<{ id: string; name: string; detail?: string; peer?: PeerView; group?: GroupView }>>([])
const { list, rows, remaining, showMore } = useContactBatch(() =>
  items.value.filter(item => matchesPerson(query.value, [item.name, item.peer?.nick ?? ''], [item.detail ?? ''])),
  () => query.value
)

// 只在进入排除页时加载会话。保留已隐藏或暂时找不到联系人的排除项，避免保存时意外重新纳入。
async function load(): Promise<void> {
  state.value = 'loading'
  try {
    const [conversations, peers, groups, compat] = await Promise.all([
      window.pantry.listConversations(), window.pantry.getPeers(), window.pantry.listGroups(),
      window.pantry.listAssistantCompatChats()
    ])
    const people = new Map(peers.map(peer => [peer.nodeId, peer]))
    const chats = new Map(groups.map(group => [group.groupId, group]))
    const identities = contactIdentities(peers)
    const contacts = new Map(compat.map(row => [row.id, row.name]))
    const names = new Map<string, number>()
    for (const name of contacts.values()) names.set(name, (names.get(name) ?? 0) + 1)
    const ids = new Set([...props.excluded, ...conversations.map(conv => conv.id), ...contacts.keys()])
    items.value = [...ids].map(id => {
      const key = id.slice(id.indexOf(':') + 1)
      if (id.startsWith('compat:')) {
        const source = id.startsWith(nwtCaptureId('ipmsg', '')) ? tr('飞鸽/飞秋互通') : tr('内网通')
        const target = key.slice(key.indexOf(':') + 1)
        const name = contacts.get(id) || target
        const hint = target.startsWith('nwt:') ? target.slice(-6) : target
        return { id, name, detail: (names.get(name) ?? 0) > 1 ? source + ' · ' + hint : source }
      }
      if (id.startsWith('group:')) {
        const group = chats.get(key)
        return { id, group, name: group?.name || key, detail: tr('讨论组') }
      }
      const peer = people.get(key)
      return { id, peer, name: peer?.remark || peer?.nick || key, detail: peer && identities.get(peer) }
    })
    state.value = 'ready'
  } catch {
    state.value = 'failed'
  }
}
void load()
</script>

<template>
  <div class="assistant-page exclusions">
    <p>{{ tr('勾选后，助手不再使用这些会话的消息。') }}</p>
    <NInput v-model:value="query" size="small" clearable :placeholder="tr('搜索昵称、备注、首字母或讨论组')"
      :input-props="{ 'aria-label': tr('搜索会话') }" />
    <p v-if="state === 'loading'" role="status">{{ tr('正在加载…') }}</p>
    <p v-else-if="state === 'failed'" role="alert">
      {{ tr('未能读取会话列表') }} <NButton text type="primary" @click="load">{{ tr('重试') }}</NButton>
    </p>
    <div v-else ref="list" class="list">
      <label v-for="row in rows" :key="row.id" :title="row.name">
        <AvatarMark v-if="row.peer" class="avatar" :avatar="row.peer.avatar" :avatar-hash="row.peer.avatarHash" :name="row.name" />
        <AvatarMark v-else-if="row.id.startsWith('compat:')" class="avatar" :avatar="-1" :name="row.name" />
        <GroupAvatar v-else-if="row.id.startsWith('group:')" class="avatar" :avatar-hash="row.group?.avatarHash" />
        <span class="truncate">{{ row.name }}</span>
        <small v-if="row.detail" class="truncate">{{ row.detail }}</small>
        <input v-model="draft" type="checkbox" :value="row.id" :disabled="saving" />
      </label>
      <MoreContacts v-if="remaining" :remaining="remaining" mixed @click="showMore" />
      <p v-if="!rows.length">{{ query ? tr('没有匹配的会话') : tr('暂无会话') }}</p>
    </div>
  </div>
  <footer class="assistant-actions">
    <NButton quaternary :disabled="saving" @click="emit('cancel')">{{ tr('取消') }}</NButton>
    <NButton type="primary" :loading="saving" :disabled="saving || state !== 'ready'" @click="emit('save', [...draft])">
      {{ tr('保存') }}
    </NButton>
  </footer>
</template>

<style scoped>
.exclusions { display: flex; flex-direction: column; gap: 10px; }
.list { overflow-y: auto; min-height: 0; }
label {
  height: 46px; padding: 0 6px; display: flex; align-items: center; gap: 10px;
  cursor: pointer; border-radius: var(--radius-control);
}
label:hover, label:focus-within { background: var(--surface-hover); }
.avatar { width: 32px; height: 32px; flex: none; }
p, small { color: var(--text-2); font-size: var(--font-sm); }
input { width: 16px; height: 16px; accent-color: var(--primary); margin-left: auto; flex: none; }
</style>
