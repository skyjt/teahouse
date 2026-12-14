<script setup lang="ts">
import { computed } from 'vue'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{
  showLatest: boolean
  unread: number
  muted?: boolean
  showBack?: boolean
  notice?: string
}>()
defineEmits<{ latest: []; back: [] }>()

const incoming = computed(() => {
  if (!props.showLatest || !props.unread) return ''
  return props.unread === 1 ? tr('1 条新消息') : tr('{0} 条新消息', { 0: props.unread > 99 ? '99+' : props.unread })
})
const latestLabel = computed(() => incoming.value
  ? tr('回到最新消息') + ' · ' + tr('{0} 条未读消息', { 0: props.unread })
  : tr('回到最新消息'))
</script>

<template>
  <div class="chat-navigation" :class="{ active: showBack || showLatest }">
    <span role="status" :class="notice ? 'notice' : 'sr-only'">{{ notice || incoming }}</span>
    <button v-if="showBack" type="button" class="jump-back" @click="$emit('back')">
      <PantryIcon name="chevron-left" :size="16" />{{ tr('返回原位置') }}
    </button>
    <button v-if="showLatest" type="button" class="jump-latest" :class="{ incoming: incoming && !muted }"
      :aria-label="latestLabel" :title="latestLabel" @click="$emit('latest')">
      <PantryIcon name="chevron-down" :size="17" />{{ incoming || tr('回到最新') }}
    </button>
  </div>
</template>

<style scoped>
.chat-navigation {
  flex: none;
  position: relative;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 7px;
  pointer-events: none;
}
.chat-navigation.active { padding: 4px clamp(10px, 1.35vw, 20px) 8px; }
button, .notice {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 12px 6px 9px;
  min-height: 32px;
  border-radius: var(--radius-pill);
  background: var(--material-strong);
  color: var(--primary-hover);
  border: 1px solid var(--line);
  box-shadow: var(--shadow-soft);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
}
button { pointer-events: auto; cursor: pointer; white-space: nowrap; }
button:hover { border-color: var(--primary); box-shadow: var(--shadow-float); }
button:active { background: var(--surface-pressed); }
.incoming { background: var(--primary); border-color: transparent; color: var(--on-primary); }
.incoming:hover { background: var(--primary-hover); }
.notice { position: absolute; right: 14px; bottom: calc(100% + 6px); max-width: calc(100% - 28px); color: var(--text-1); font-weight: 400; }
.sr-only { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
@media (prefers-reduced-motion: no-preference) {
  button { animation: appear 140ms ease-out; }
  @keyframes appear { from { opacity: 0; transform: translateY(4px); } }
}
</style>
