<script setup lang="ts">
import { computed } from 'vue'
import type { PeerView } from '../../../shared/ipc'
import { nwtAvatarUrl, type NwtPeer } from '../../../shared/nwt'
import { tr } from '../utils/i18n'
import AvatarMark from './AvatarMark.vue'

const props = defineProps<{ peer: PeerView | NwtPeer; duplicate: boolean; selected?: boolean | 'page'; detail?: string }>()
const compat = computed(() => 'nodeId' in props.peer ? undefined : props.peer)
const name = computed(() => 'nodeId' in props.peer ? props.peer.remark || props.peer.nick || props.peer.nodeId.slice(0, 8) : props.peer.name)
const pending = computed(() => compat.value?.profilePending || compat.value?.presencePending)
const description = computed(() => {
  const p = compat.value
  const source = p?.client === 'unknown' ? tr('手动地址') : p?.client === 'ipmsg' ? 'IP Messenger' : ''
  const state = p?.profilePending ? tr('等待资料') : ''
  const address = props.peer.ip !== name.value ? props.peer.ip : ''
  const full = [name.value, p?.group || props.detail, address, source, state].filter(Boolean).join(' · ')
  return {
    full,
    detail: [state || (props.duplicate ? address : props.detail), source].filter(Boolean).join(' · '),
    focus: address || p?.group,
    label: pending.value ? full : full + ' · ' + tr(props.peer.online ? '在线' : '离线')
  }
})
</script>

<template>
  <button type="button" class="tree-row peer" :class="{ 'nwt-row': compat }"
    :title="description.full" :aria-label="description.label" :aria-current="selected || undefined">
    <AvatarMark class="peer-avatar" :name="name" :avatar="'nodeId' in peer ? peer.avatar : -1"
      :avatar-hash="'nodeId' in peer ? peer.avatarHash : undefined"
      :compat-ready="compat?.chatConnected" :compat-photo="compat && nwtAvatarUrl(compat)"
      :presence="pending ? undefined : peer.online ? 'online' : 'offline'" :offline="!pending && !peer.online" />
    <span class="peer-main">
      <span class="peer-name truncate" :class="{ dim: !pending && !peer.online }">{{ name }}</span>
      <span v-if="description.detail || description.focus" class="peer-sub truncate" :class="{ 'focus-only': !description.detail }">
        {{ description.detail || description.focus }}
      </span>
    </span>
  </button>
</template>

<style scoped>
.peer {
  padding-inline-start: calc(24px + var(--indent, 0px));
  min-height: 54px;
  gap: 12px;
}
.peer-avatar { flex: none; width: var(--avatar-list); height: var(--avatar-list); font-size: 16px; }
.peer-main { display: grid; gap: 2px; min-width: 0; }
.peer-name { font-size: 15px; line-height: 20px; }
.peer-name.dim { color: var(--text-2); }
.peer-sub { font-size: var(--font-xs); line-height: 17px; color: var(--text-3); font-variant-numeric: tabular-nums; }
.peer:not(:focus-visible) .focus-only { display: none; }
.peer[aria-current] { background: var(--surface-selected); }
.peer[aria-current] .peer-name { color: var(--primary-hover); font-weight: 700; }
.peer[aria-current] .peer-sub { color: var(--text-2); }
</style>
