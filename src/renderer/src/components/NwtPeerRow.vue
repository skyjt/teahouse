<script setup lang="ts">
import { computed } from 'vue'
import { isNwtGroup, nwtAvatarUrl, nwtKey, nwtNoticeText, type NwtNotice, type NwtContact } from '../../../shared/nwt'
import { tr } from '../utils/i18n'
import AvatarMark from './AvatarMark.vue'
import ConversationRow from './ConversationRow.vue'
import GroupAvatar from './GroupAvatar.vue'
import NwtMark from './NwtMark.vue'

const props = defineProps<{
  peer: NwtContact
  identity?: string
  compactSource?: boolean
  active?: boolean
  pinned?: boolean
  muted?: boolean
  draft?: boolean
  summary?: string
  detailTitle?: string
  notice?: NwtNotice
  unread?: number
  lastAt?: number
}>()
defineEmits<{ open: [ip: string] }>()

const detail = computed(() => {
  if (props.notice) return tr(nwtNoticeText[props.notice])
  if (props.summary) return props.summary
  const peer = props.peer
  if (isNwtGroup(peer)) {
    return peer.state === 'invited' ? tr('群邀请') : tr('{0} 位成员', { 0: peer.members.length })
  }
  if (peer.profilePending) return tr('等待资料')
  return [peer.group, peer.ip].filter(Boolean).join(' · ')
})
</script>

<template>
  <ConversationRow
    class="nwt-row"
    :name="peer.name"
    :identity="identity"
    :active="active"
    :pinned="pinned"
    :muted="muted"
    :draft="draft"
    :last-at="lastAt"
    :unread="unread"
    :detail-title="detailTitle || (lastAt ? undefined : detail)"
    @click="$emit('open', nwtKey(peer))"
  >
    <template v-if="$slots.name" #name><slot name="name" /></template>
    <template #avatar>
      <GroupAvatar v-if="isNwtGroup(peer)" class="conv-avatar" :icon-size="24" />
      <AvatarMark
        v-else
        class="conv-avatar"
        :name="peer.name"
        :avatar="-1"
        :compat-ready="peer.chatConnected"
        :compat-photo="nwtAvatarUrl(peer)"
        :presence="peer.profilePending || peer.presencePending ? undefined : peer.online ? 'online' : 'offline'"
      />
    </template>
    <template #source>
      <NwtMark v-if="isNwtGroup(peer) || peer.client === 'nwt'" :group="isNwtGroup(peer)" />
      <small v-else-if="peer.client === 'unknown'" class="source" :title="tr('手动地址')">{{ tr('手动地址') }}</small>
      <small v-else class="source" :class="{ compact: compactSource }" title="IP Messenger" aria-label="IP Messenger">
        {{ compactSource ? 'IPM' : 'IP Messenger' }}
      </small>
    </template>
    <template #default><slot :detail="detail">{{ detail }}</slot></template>
  </ConversationRow>
</template>

<style scoped>
.source {
  max-width: 52%;
  overflow: hidden;
  text-overflow: ellipsis;
  border: 1px solid var(--primary-border);
  border-radius: 5px;
  padding: 0 4px;
  color: var(--primary-hover);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
}
.compact { flex: none; padding: 0 2px; }
</style>
