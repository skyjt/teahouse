<script setup lang="ts">
import { tr } from '../utils/i18n'
import { listTime } from '../utils/time'
import PantryIcon from './PantryIcon.vue'
import UnreadBadge from './UnreadBadge.vue'

defineProps<{
  name: string
  identity?: string
  active?: boolean
  pinned?: boolean
  muted?: boolean
  draft?: boolean
  mentioned?: boolean
  lastAt?: number
  unread?: number
  detailTitle?: string
}>()
</script>

<template>
  <button
    type="button"
    class="conversation-row"
    :class="{ active, pinned, unread: unread && !muted }"
    :aria-current="active ? 'true' : undefined"
  >
    <slot name="avatar" />
    <span class="conv-main">
      <span class="headline">
        <strong class="conv-name" :class="{ duplicate: identity }" :title="name"><slot name="name">{{ name }}</slot></strong>
        <slot name="source" />
        <!-- 窄栏截断 IPv4 时保留最能区分同网段同事的末段。 -->
        <span v-if="identity" class="identity" :title="identity" :dir="/^[\d.]+$/.test(identity) ? 'rtl' : undefined">{{ identity }}</span>
        <span v-if="lastAt" class="conv-time">{{ listTime(lastAt) }}</span>
      </span>
      <span class="summary">
        <span v-if="mentioned" class="mention" :title="tr('[有人@我]')" role="img" :aria-label="tr('[有人@我]')">
          @
        </span>
        <span class="conv-preview sub" :title="detailTitle"><slot /></span>
        <span v-if="draft" class="draft-label" role="img" :aria-label="tr('草稿')"
          :title="tr('草稿') + ' · ' + tr('退出应用后，草稿会清空。')">
          <PantryIcon v-if="unread && (mentioned || pinned || muted)" name="edit" :size="14" />
          <template v-else>{{ tr('草稿') }}</template>
        </span>
        <span v-if="pinned" class="flag" role="img" :aria-label="tr('置顶')" :title="tr('置顶')"><PantryIcon name="pin" :size="13" /></span>
        <span v-if="muted" class="flag" role="img" :aria-label="tr('静音')" :title="tr('静音')"><PantryIcon name="bell-off" :size="13" /></span>
        <UnreadBadge v-if="unread" :count="unread" :muted="muted" />
      </span>
    </span>
  </button>
</template>

<style scoped>
.conversation-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 64px;
  padding: 8px 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--text-1);
  font: inherit;
  text-align: start;
  cursor: pointer;
  transition: background-color var(--motion-feedback) ease;
}
.conversation-row:hover { background: var(--surface-hover); }
.active, .active:hover {
  background: var(--surface-selected);
}
.active .conv-name { color: var(--primary-hover); }
.conversation-row:active { background: var(--surface-pressed); }
.conversation-row:focus-visible { outline-offset: -2px; }
:slotted(.conv-avatar) {
  flex: none;
  width: var(--avatar-list);
  height: var(--avatar-list);
  font-size: 16px;
}
.conv-main {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}
.headline, .summary {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 5px;
  line-height: 20px;
}
.conv-name, .identity, .conv-preview, .mention {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.conv-name { font-size: 15px; font-weight: 500; }
.unread .conv-name, .active .conv-name { font-weight: 650; }
.duplicate { max-width: 38%; }
.identity { flex: 1 0 30px; text-align: left; font-size: 12px; color: var(--primary-hover); }
.identity[dir] { flex-basis: 36px; }
.conv-time { margin-inline-start: auto; flex: none; font-size: 12px; color: var(--text-3); }
.summary { font-size: 13px; line-height: 18px; color: var(--text-3); gap: 4px; }
.unread .conv-preview, .active .conv-preview { color: var(--text-2); }
.conv-preview { flex: 1; min-height: 18px; }
.flag { display: inline-flex; flex: none; color: var(--text-3); }
.draft-label { display: inline-flex; flex: none; font-size: var(--font-xs); font-weight: 600; color: var(--primary-hover); }
.mention { flex: none; font-size: 14px; font-weight: 700; color: var(--badge); }
@media (prefers-reduced-motion: reduce) {
  .conversation-row { transition: none; }
}
</style>
