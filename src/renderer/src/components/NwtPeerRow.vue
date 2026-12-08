<script setup lang="ts">
import NwtMark from './NwtMark.vue'
import PantryIcon from './PantryIcon.vue'
import { isNwtGroup, nwtAvatarUrl, nwtKey, nwtNoticeText, type NwtNotice, type NwtContact } from '../../../shared/nwt'
import GroupAvatar from './GroupAvatar.vue'
import AvatarMark from './AvatarMark.vue'
import { tr } from '../utils/i18n'
import { listTime } from '../utils/time'

defineProps<{ peer: NwtContact; active?: boolean; pinned?: boolean; muted?: boolean; summary?: string; notice?: NwtNotice; unread?: number; lastAt?: number }>()
defineEmits<{ open: [ip: string] }>()
</script>

<template>
  <button type="button" class="nwt-row" :class="{ active, pinned }" :aria-current="active ? 'true' : undefined"
    @click="$emit('open', nwtKey(peer))">
    <GroupAvatar v-if="isNwtGroup(peer)" class="avatar" :icon-size="22" />
    <AvatarMark v-else class="avatar" :name="peer.name" :avatar="-1" :compat-ready="peer.chatConnected" :compat-photo="nwtAvatarUrl(peer)" :presence="peer.profilePending || peer.presencePending ? undefined : peer.online ? 'online' : 'offline'" />
    <span class="details">
      <span class="line">
        <strong :title="peer.name">{{ peer.name }}</strong>
        <NwtMark v-if="isNwtGroup(peer) || peer.client === 'nwt'" :group="isNwtGroup(peer)" />
        <small v-else class="source">{{ peer.client === 'unknown' ? tr('手动地址') : 'IP Messenger' }}</small>
        <span v-if="pinned" class="flag" role="img" :aria-label="tr('置顶')" :title="tr('置顶')"><PantryIcon name="pin" :size="14" /></span>
        <span v-if="muted" class="flag" role="img" :aria-label="tr('静音')" :title="tr('静音')"><PantryIcon name="bell-off" :size="14" /></span>
        <span v-if="lastAt" class="conv-time">{{ listTime(lastAt) }}</span>
      </span>
      <span class="line">
        <span class="sub">{{ notice ? tr(nwtNoticeText[notice]) : summary || (isNwtGroup(peer) ? (peer.state === 'invited' ? tr('群邀请') : tr('{0} 位成员', { 0: peer.members.length })) : peer.profilePending ? tr('等待资料') : peer.ip) }}</span>
        <span v-if="unread" class="badge" :class="{ muted }" role="img" :aria-label="tr('{0} 条未读消息', { 0: unread })">{{ unread > 99 ? '99+' : unread }}</span>
      </span>
    </span>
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
.nwt-row.pinned { background: var(--bg-pinned); }
.flag { color: var(--text-2); flex: none; display: inline-flex; }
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
.line { display: flex; min-width: 0; align-items: center; gap: 6px; }
strong, .sub { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
strong { font-size: 15px; font-weight: 600; }
.source { flex: none; border: 1px solid var(--primary-border); border-radius: 5px; padding: 0 5px; color: var(--primary-hover); white-space: nowrap; font-size: 11px; }
.sub { flex: 1; color: var(--text-2); font-size: 13px; }
@media (prefers-reduced-motion: reduce) {
  .nwt-row { transition: none; }
}
</style>
