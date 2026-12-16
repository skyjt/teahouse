<script setup lang="ts">
import { tr, language } from '../utils/i18n'
import { computed, defineAsyncComponent, nextTick, reactive, ref } from 'vue'
import type { PeerView } from '../../../shared/ipc'
import { contactBatchSize } from '../utils/use-contact-batch'
import { buildContactDirectory, directoryRows, type DirectoryRow } from '../utils/contact-directory'
import { useDirectoryStore } from '../stores/directory'
import { useNwtStore } from '../stores/nwt'
import DirectoryContact from './DirectoryContact.vue'
import MoreContacts from './MoreContacts.vue'
import PantryIcon from './PantryIcon.vue'
import { contactRowHeight, type VirtualListHandle } from '../utils/list-layout'
import VirtualList from './VirtualList.vue'

// 通讯录三级折叠树（F-DISC-4 / ui-design §4）：公司 ▸ 部门 ▸ 团队 ▸ 成员。
// 字段空缺逐级跳过，全空归"未分组"；组内在线优先（registry 已排序）。

const NwtDirectoryGroup = defineAsyncComponent(() => import('./NwtDirectoryGroup.vue'))
const nwt = useNwtStore()
const directory = useDirectoryStore()
defineProps<{ selectedId?: string | null; showCompat: boolean; managingCompat: boolean }>()
const emit = defineEmits<{ select: [peer: PeerView]; chat: [nodeId: string]; compat: [key: string]; manageCompat: []; createCompat: [] }>()
const collapsed = reactive(new Set<string>())
const branches = computed(() => buildContactDirectory(directory.ordinary, language.value, tr('未分组')))
const list = ref<VirtualListHandle>()
const limits = reactive(new Map<string, number>())
const rows = computed(() => directoryRows(branches.value, collapsed, limits, contactBatchSize))

function rowHeight(row: DirectoryRow): number {
  return row.kind === 'group' ? 38 : row.kind === 'peer' ? contactRowHeight : 34
}

function showMore(key: string, index: number, event: MouseEvent): void {
  limits.set(key, (limits.get(key) ?? contactBatchSize) + contactBatchSize)
  // 键盘激活后，原来“显示更多”的位置正好是新增的第一人。
  if (event.detail === 0) void nextTick(() => list.value?.focusRow(index))
}

function toggle(key: string): void {
  if (collapsed.has(key)) collapsed.delete(key)
  else collapsed.add(key)
}
</script>

<template>
  <div class="pane">
    <VirtualList v-if="rows.length || showCompat" ref="list" class="tree" :label="tr('通讯录')"
      :items="rows" :item-key="row => row.key" :row-height="rowHeight">
      <template #header>
        <NwtDirectoryGroup v-if="showCompat" :managing="managingCompat" :expanded="nwt.directoryExpanded"
          :identities="directory.identities"
          :peers="directory.compatPeers" :groups="nwt.directoryGroups" :online="directory.compatOnline" :mode="nwt.view.mode" :can-create="nwt.view.running && nwt.view.mode === 'native'"
          @create="emit('createCompat')" @toggle="nwt.directoryExpanded = !nwt.directoryExpanded" @open="key => emit('compat', key)" @manage="emit('manageCompat')" />
      </template>
      <template #default="{ item: row, index }">
        <button v-if="row.kind === 'group'" type="button" class="tree-row group"
          :style="{ '--indent': row.branch.level * 12 + 'px' }"
          :title="row.branch.label + ' · ' + tr('{0} / {1} 在线', { 0: row.branch.online, 1: row.branch.total })"
          :aria-label="row.branch.label + ' · ' + tr('{0} / {1} 在线', { 0: row.branch.online, 1: row.branch.total })"
          :aria-expanded="row.expanded" @click="toggle(row.branch.key)">
          <PantryIcon class="arrow" name="chevron-right" size="inline" />
          <span class="g-label">{{ row.branch.label }}</span>
          <span class="g-count">{{ row.branch.online }}/{{ row.branch.total }}</span>
        </button>
        <DirectoryContact v-else-if="row.kind === 'peer'" :peer="row.peer"
          :style="{ '--indent': row.branch.level * 12 + 'px' }"
          :duplicate="directory.identities.has(row.peer)" :selected="row.peer.nodeId === selectedId"
          @click="emit('select', row.peer)" @dblclick="emit('chat', row.peer.nodeId)" />
        <MoreContacts v-else :remaining="row.remaining" @click="showMore(row.branch.key, index, $event)" />
      </template>
    </VirtualList>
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
  flex: 1;
  padding: 0 8px 10px;
}
</style>
