<script setup lang="ts">
import { tr, language } from '../utils/i18n'
import { computed, defineAsyncComponent, reactive } from 'vue'
import type { PeerView } from '../../../shared/ipc'
import { buildContactDirectory } from '../utils/contact-directory'
import { useDirectoryStore } from '../stores/directory'
import { useNwtStore } from '../stores/nwt'
import { usePeersStore } from '../stores/peers'
import PeerDirectoryBranch from './PeerDirectoryBranch.vue'

// 通讯录三级折叠树（F-DISC-4 / ui-design §4）：公司 ▸ 部门 ▸ 团队 ▸ 成员。
// 字段空缺逐级跳过，全空归"未分组"；组内在线优先（registry 已排序）。

const NwtDirectoryGroup = defineAsyncComponent(() => import('./NwtDirectoryGroup.vue'))
const nwt = useNwtStore()
const peersStore = usePeersStore()
defineProps<{ selectedId?: string | null; showCompat: boolean; managingCompat: boolean }>()
const emit = defineEmits<{ select: [peer: PeerView]; chat: [nodeId: string]; compat: [key: string]; manageCompat: []; createCompat: [] }>()
const collapsed = reactive(new Set<string>())
const branches = computed(() => buildContactDirectory(peersStore.peers, language.value, tr('未分组')))
const directory = useDirectoryStore()
function toggle(key: string): void {
  if (collapsed.has(key)) collapsed.delete(key)
  else collapsed.add(key)
}
</script>

<template>
  <div class="pane">
    <ul v-if="peersStore.peers.length || showCompat" class="tree" :aria-label="tr('通讯录')">
      <NwtDirectoryGroup v-if="showCompat" :managing="managingCompat" :expanded="nwt.directoryExpanded"
        :identities="directory.identities"
        :peers="nwt.directoryPeers" :groups="nwt.directoryGroups" :online="nwt.onlinePeers" :mode="nwt.view.mode" :can-create="nwt.view.running && nwt.view.mode === 'native'"
        @create="emit('createCompat')" @toggle="nwt.directoryExpanded = !nwt.directoryExpanded" @open="key => emit('compat', key)" @manage="emit('manageCompat')" />
      <PeerDirectoryBranch
        v-for="branch in branches"
        :key="branch.key"
        :branch="branch"
        :identities="directory.identities"
        :collapsed="collapsed"
        :selected-id="selectedId"
        @toggle="toggle"
        @select="p => emit('select', p)"
        @chat="id => emit('chat', id)"
      />
    </ul>
  </div>
</template>

<style scoped>
.pane {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  padding-bottom: 8px;
}
.tree {
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
  flex: 1;
  padding: 0 8px 10px;
}
</style>
