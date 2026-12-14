<script setup lang="ts">
import { tr } from '../utils/i18n'

defineProps<{ count: number; muted?: boolean }>()
</script>

<template>
  <span class="badge" :class="{ muted }" role="img" :aria-label="tr('{0} 条未读消息', { 0: count })">
    {{ count > 99 ? '99+' : count }}
  </span>
</template>

<style scoped>
.badge {
  flex: none;
  min-width: 18px;
  line-height: 18px;
  padding: 0 5px;
  border-radius: var(--radius-pill);
  background: var(--badge);
  color: var(--on-badge);
  font-size: 11px;
  font-weight: 600;
  text-align: center;
}
.badge.muted { background: var(--line); color: var(--text-2); }
</style>
