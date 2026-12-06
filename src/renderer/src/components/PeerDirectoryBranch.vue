<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PeerView } from '../../../shared/ipc'
import type { ContactBranch } from '../utils/contact-directory'
import { tr } from '../utils/i18n'
import AvatarMark from './AvatarMark.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ branch: ContactBranch; collapsed: ReadonlySet<string>; selectedId?: string | null }>()
const emit = defineEmits<{
  toggle: [key: string]
  select: [peer: PeerView]
  chat: [nodeId: string]
}>()
const expanded = computed(() => !props.collapsed.has(props.branch.key))
const visited = ref(expanded.value)
watch(expanded, open => { if (open) visited.value = true })
const retainChildren = computed(() => expanded.value || (visited.value && props.branch.total <= 32))
function displayName(peer: PeerView): string {
  return peer.remark || peer.nick
}
</script>

<template>
  <li>
    <button
      type="button"
      class="tree-row group"
      :style="{ paddingLeft: (12 + branch.level * 14) + 'px' }"
      :aria-expanded="expanded"
      @click="emit('toggle', branch.key)"
    >
      <PantryIcon class="arrow" name="chevron-right" :size="14" />
      <span class="g-label">{{ branch.label }}</span>
      <span class="g-count">({{ branch.online }}/{{ branch.total }})</span>
    </button>
    <ul v-if="retainChildren" v-show="expanded" class="branch-children">
      <li v-for="peer in branch.peers" :key="peer.nodeId">
        <button
          type="button"
          class="tree-row peer"
          :style="{ paddingLeft: (12 + (branch.level + 1) * 14) + 'px' }"
          :aria-label="`${displayName(peer)}，${peer.online ? tr('在线') : tr('离线')}，${peer.ip}`"
          :aria-current="peer.nodeId === selectedId ? 'true' : undefined"
          @click="emit('select', peer)"
          @dblclick="emit('chat', peer.nodeId)"
        >
          <AvatarMark
            class="peer-avatar"
            :class="{ off: !peer.online }"
            :avatar="peer.avatar"
            :avatar-hash="peer.avatarHash"
            :name="displayName(peer)"
            :offline="!peer.online"
          />
          <span class="peer-main">
            <span class="peer-name" :class="{ dim: !peer.online }">
              {{ displayName(peer) }}
            </span>
            <span class="peer-sub">{{ peer.ip }}</span>
          </span>
          <span class="dot" :class="peer.online ? 'on' : 'off'"></span>
        </button>
      </li>
      <PeerDirectoryBranch
        v-for="child in branch.groups"
        :key="child.key"
        :branch="child"
        :collapsed="collapsed"
        :selected-id="selectedId"
        @toggle="key => emit('toggle', key)"
        @select="p => emit('select', p)"
        @chat="id => emit('chat', id)"
      />
    </ul>
  </li>
</template>

<style scoped>
.branch-children { list-style: none; }
.tree-row {
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
  margin: 1px 0;
  padding-top: 7px;
  padding-bottom: 7px;
  padding-right: 10px;
  border-radius: var(--radius-panel);
  cursor: pointer;
  font-size: 13px;
  transition: background-color var(--motion-feedback) ease;
}
.tree-row:hover { background: var(--surface-hover); }
.tree-row.peer { min-height: 52px; gap: 10px; }
.tree-row.peer[aria-current='true'] { background: var(--surface-selected); box-shadow: inset 0 0 0 1px var(--primary-border); }
.tree-row:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
.tree-row:active { background: var(--surface-pressed); }
.arrow { flex: none; color: var(--text-3); transition: transform var(--motion-feedback) var(--ease-out); }
.tree-row[aria-expanded="true"] .arrow { transform: rotate(90deg); }
.g-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: var(--text-2); }
.g-count {
  flex: none;
  margin-inline-start: auto;
  font-size: 12px;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}
.peer-avatar {
  width: var(--avatar-list);
  height: var(--avatar-list);
  border-radius: 50%;
  background: transparent;
  color: var(--on-primary);
  display: grid;
  place-items: center;
  font-size: 15px;
  flex-shrink: 0;
}
.peer-avatar.off { background: transparent; }
.peer-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.peer-name {
  color: var(--text-1);
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.peer-name.dim { color: var(--text-2); }
.peer-sub { font-size: 12px; color: var(--text-2); font-variant-numeric: tabular-nums; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.dot.on { background: var(--online); }
.dot.off { background: var(--offline); }
@media (prefers-reduced-motion: reduce) {
  .tree-row, .arrow { transition: none; }
}
</style>
