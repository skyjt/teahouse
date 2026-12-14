<script setup lang="ts">
import NwtMark from './NwtMark.vue'
import { nwtKey, type NwtGroup, type NwtMode, type NwtPeer } from '../../../shared/nwt'
import { defineAsyncComponent } from 'vue'
import { tr } from '../utils/i18n'
import type { ContactIdentities } from '../utils/contact-identity'
import { useContactBatch } from '../utils/use-contact-batch'
import DirectoryContact from './DirectoryContact.vue'
import MoreContacts from './MoreContacts.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ canCreate: boolean; peers: NwtPeer[]; identities: ContactIdentities; groups: NwtGroup[]; online: number; mode?: NwtMode; expanded: boolean; managing: boolean }>()
const emit = defineEmits<{ open: [key: string]; manage: []; toggle: []; create: [] }>()
const { list, rows, remaining, showMore } = useContactBatch(() => props.peers, () => props.expanded)
const NwtPeerRow = defineAsyncComponent(() => import('./NwtPeerRow.vue'))
</script>

<template>
  <li class="compat-directory">
    <button type="button" class="tree-row group directory-toggle" :aria-expanded="expanded"
      aria-controls="compat-directory-members" @click="emit('toggle')">
      <PantryIcon class="arrow" name="chevron-right" :size="14" />
      <NwtMark :size="17" decorative />
      <span class="g-label" :title="mode === 'ipmsg' ? tr('内网通与飞鸽联系人') : tr('内网通联系人')">
        {{ mode === 'ipmsg' ? tr('内网通与飞鸽') : tr('内网通') }}
      </span>
      <span class="g-count" :title="tr('{0} / {1} 在线', { 0: online, 1: peers.length })"
        :aria-label="tr('{0} / {1} 在线', { 0: online, 1: peers.length })">{{ online }}/{{ peers.length }}</span>
    </button>
    <div v-show="expanded" id="compat-directory-members">
      <template v-if="expanded">
        <div class="directory-actions">
          <button type="button" class="manage" :title="tr('发现与管理联系人')" :aria-label="tr('发现与管理联系人')" :aria-pressed="managing" @click="emit('manage')">
            <PantryIcon name="settings" :size="15" />{{ tr('管理') }}
          </button>
          <button v-if="canCreate" type="button" class="manage create" @click="emit('create')">
            <PantryIcon name="users" :size="15" />{{ tr('建群') }}
          </button>
        </div>
        <template v-if="groups.length">
          <h3>{{ tr('群聊（{0}）', { 0: groups.length }) }}</h3>
          <ul class="members">
            <li v-for="group in groups" :key="group.id">
              <NwtPeerRow :peer="group" @open="key => emit('open', key)" />
            </li>
          </ul>
        </template>
        <h3 v-if="groups.length && peers.length">{{ tr('联系人') }}</h3>
        <ul v-if="peers.length" ref="list" class="members">
          <li v-for="peer in rows" :key="nwtKey(peer)">
            <DirectoryContact :peer="peer" :duplicate="identities.has(peer)" @click="emit('open', nwtKey(peer))" />
          </li>
        </ul>
        <p v-else-if="!groups.length" class="empty">{{ tr('暂未发现兼容联系人') }}</p>
        <MoreContacts v-if="remaining" :remaining="remaining" @click="showMore" />
      </template>
    </div>
  </li>
</template>

<style scoped>
.directory-toggle { gap: 6px; }
.members { list-style: none; }
.empty, h3 { font-size: var(--font-xs); color: var(--text-2); margin: 0; padding: 8px 12px; }
.directory-actions { display: flex; gap: 8px; padding: 0 0 4px 16px; }
.manage {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  min-height: 32px;
  background: transparent;
  border: 0;
  border-radius: var(--radius-control);
  font: inherit;
  font-size: var(--font-xs);
  color: var(--text-2);
  cursor: pointer;
}
.manage:hover { background: var(--surface-hover); }
.manage[aria-pressed="true"] { color: var(--primary-hover); background: var(--surface-selected); }
</style>
