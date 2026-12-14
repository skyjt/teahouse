<script setup lang="ts">
import { computed } from 'vue'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ position?: { index: number; total: number | null } | null }>()
const description = computed(() => {
  const hit = props.position
  if (!hit) return tr('查看历史')
  const at = hit.total === null
    ? tr('第 {0} 条结果', { 0: hit.index })
    : tr('第 {0} 条结果，共 {1} 条', { 0: hit.index, 1: hit.total })
  return tr('查看历史') + ' · ' + at
})
</script>

<template>
  <span class="history-position" :title="description" role="group" :aria-label="description">
    <PantryIcon name="clock" :size="15" />
    <span class="label">{{ tr('查看历史') }}</span>
  </span>
</template>

<style scoped>
.history-position {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--primary-hover);
  white-space: nowrap;
}
@media (max-width: 900px) {
  .label { display: none; }
}
</style>
