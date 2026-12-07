<script setup lang="ts">
import { nwtKey, type NwtGroup, type NwtMode, type NwtPeer } from '../../../shared/nwt'
import { defineAsyncComponent, ref, watch } from 'vue'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ canCreate: boolean; peers: NwtPeer[]; groups: NwtGroup[]; online: number; mode?: NwtMode; expanded: boolean; managing: boolean }>()
const emit = defineEmits<{ open: [key: string]; manage: []; toggle: []; create: [] }>()
const visiblePeers = ref(40)
watch(() => props.expanded, expanded => { if (!expanded) visiblePeers.value = 40 })
const NwtPeerRow = defineAsyncComponent(() => import('./NwtPeerRow.vue'))
</script>

<template>
  <li class="compat-directory">
    <button type="button" class="directory-toggle" :aria-expanded="expanded"
      aria-controls="compat-directory-members" @click="emit('toggle')">
      <span class="network-mark"><PantryIcon name="network" :size="20" /></span>
      <span class="directory-heading">
        <strong>{{ mode === 'ipmsg' ? tr('内网通与飞鸽联系人') : tr('内网通联系人') }}</strong>
        <span class="count">{{ tr('{0} / {1} 在线', { 0: online, 1: peers.length }) }}</span>
      </span>
      <PantryIcon class="chevron" name="chevron-right" :size="16" />
    </button>
    <div v-show="expanded" id="compat-directory-members">
      <template v-if="expanded">
        <div class="directory-actions">
          <button type="button" class="manage" :aria-pressed="managing" @click="emit('manage')">
            <PantryIcon name="settings" :size="15" />{{ tr('发现与管理联系人') }}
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
        <ul v-if="peers.length" class="members">
          <li v-for="peer in peers.slice(0, visiblePeers)" :key="nwtKey(peer)">
            <NwtPeerRow :peer="peer" @open="key => emit('open', key)" />
          </li>
        </ul>
        <p v-else-if="!groups.length" class="empty">{{ tr('暂未发现兼容联系人') }}</p>
        <button v-if="peers.length > visiblePeers" class="manage more" type="button" @click="visiblePeers += 40">
          {{ tr('显示更多联系人（还有 {0} 人）', { 0: peers.length - visiblePeers }) }}
        </button>
      </template>
    </div>
  </li>
</template>

<style scoped>
.compat-directory {
  list-style: none;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  margin: 2px 0 8px;
}
.directory-toggle, .manage {
  display: flex;
  align-items: center;
  width: 100%;
  border: 0;
  color: var(--text-1);
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.directory-toggle {
  gap: 10px;
  padding: 8px 10px;
  min-height: 52px;
  background: var(--bg-pinned);
  border-radius: calc(var(--radius-panel) - 1px);
}
.directory-toggle[aria-expanded="true"] { border-end-start-radius: 0; border-end-end-radius: 0; }
.directory-toggle:hover, .manage:hover { background: var(--surface-hover); }
.directory-toggle:focus-visible, .manage:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
.network-mark {
  display: grid;
  place-items: center;
  flex: 0 0 32px;
  height: 32px;
  border-radius: 9px;
  background: var(--surface-selected);
  color: var(--primary-hover);
}
.directory-heading { display: grid; gap: 1px; min-width: 0; }
.directory-heading strong { font-size: 14px; line-height: 1.3; overflow-wrap: anywhere; }
.count, .empty, h3, .manage { font-size: 12px; color: var(--text-2); }
.count { font-variant-numeric: tabular-nums; }
.chevron { flex: none; margin-inline-start: auto; color: var(--text-2); }
.directory-toggle[aria-expanded="true"] .chevron { transform: rotate(90deg); }
.members { list-style: none; padding: 2px; }
.empty, h3 { margin: 0; padding: 8px 12px; }
.manage {
  gap: 7px;
  padding: 8px 12px;
  min-height: 34px;
  background: transparent;
}
.directory-actions { display: flex; align-items: center; border-bottom: 1px solid var(--line); }
.directory-actions .create { flex: none; width: auto; white-space: nowrap; color: var(--primary-hover); }
.more { justify-content: center; color: var(--primary-hover); }
.manage[aria-pressed="true"] { color: var(--primary-hover); }
</style>
