<script setup lang="ts">
import { computed } from 'vue'
import { useChatStore } from '../stores/chat'
import { useNwtStore } from '../stores/nwt'
import { tr } from '../utils/i18n'
import RailNavIcon from './RailNavIcon.vue'

// 未读角标变化只更新聊天按钮，避免重新渲染整个主窗。
const chat = useChatStore()
const nwt = useNwtStore()
const unread = computed(() => chat.totalUnread + nwt.totalUnread)
</script>

<template>
  <button type="button" :data-label="tr('聊天')"
    :aria-label="unread ? tr('聊天') + ' · ' + tr('{0} 条未读消息', { 0: unread }) : tr('聊天')">
    <RailNavIcon name="chat" />
    <span v-if="unread > 0" class="rail-badge">{{ unread > 99 ? '99+' : unread }}</span>
  </button>
</template>

<style scoped>
.rail-badge {
  position: absolute;
  top: 3px;
  right: -3px;
  min-width: 16px;
  height: 16px;
  border-radius: var(--radius-pill);
  box-shadow: 0 0 0 2px var(--rail-bg);
  background: var(--badge);
  color: var(--on-badge);
  font-size: 11px;
  font-weight: 600;
  display: grid;
  place-items: center;
  padding: 0 4px;
}
</style>
