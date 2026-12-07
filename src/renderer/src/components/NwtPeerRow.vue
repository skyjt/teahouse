<script setup lang="ts">
import { isNwtGroup, nwtKey, nwtNoticeText, type NwtNotice, type NwtContact } from '../../../shared/nwt'
import AvatarMark from './AvatarMark.vue'
import { tr } from '../utils/i18n'

defineProps<{ peer: NwtContact; active?: boolean; summary?: string; notice?: NwtNotice; unread?: number }>()
defineEmits<{ open: [ip: string] }>()
</script>

<template>
  <button type="button" class="nwt-row" :class="{ active }" :aria-current="active ? 'true' : undefined"
    @click="$emit('open', nwtKey(peer))">
    <AvatarMark class="avatar" :name="peer.name" :avatar="-1" :presence="peer.online ? 'online' : 'offline'" />
    <span class="details">
      <span class="line"><strong>{{ peer.name }}</strong><small class="source">{{ isNwtGroup(peer) ? tr('内网通群') : peer.client === 'nwt' ? tr('内网通') : peer.client === 'unknown' ? tr('手动地址') : 'IP Messenger' }}</small></span>
      <span class="sub">{{ notice ? tr(nwtNoticeText[notice]) : summary || (isNwtGroup(peer) ? (peer.state === 'invited' ? tr('群邀请') : tr('{0} 位成员', { 0: peer.members.length })) : peer.ip) }}</span>
    </span>
    <small v-if="unread" class="unread" :aria-label="tr('未读')">{{ unread > 99 ? '99+' : unread }}</small>
  </button>
</template>

<style scoped>
.nwt-row {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  min-height: 62px;
  padding: 8px 11px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--text-1);
  font: inherit;
  text-align: start;
  cursor: pointer;
  transition: background-color var(--motion-feedback) ease;
}
.nwt-row:hover { background: var(--surface-hover); }
.nwt-row:active { background: var(--surface-pressed); }
.nwt-row.active,
.nwt-row.active:hover {
  background: var(--surface-selected);
  box-shadow: inset 3px 0 var(--primary);
}
.nwt-row:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
.avatar { width: var(--avatar-list); height: var(--avatar-list); flex: none; }
.details { display: grid; gap: 3px; min-width: 0; flex: 1; }
.line { display: flex; align-items: center; gap: 6px; }
strong, .sub { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
strong { font-size: 15px; font-weight: 600; }
.source { flex: none; border: 1px solid var(--primary-border); border-radius: 5px; padding: 0 5px; color: var(--primary-hover); white-space: nowrap; font-size: 11px; }
.sub { color: var(--text-2); font-size: 13px; }
.unread { border-radius: 12px; padding: 1px 6px; background: var(--badge); color: var(--on-badge); font-variant-numeric: tabular-nums; }
@media (prefers-reduced-motion: reduce) {
  .nwt-row { transition: none; }
}
</style>
