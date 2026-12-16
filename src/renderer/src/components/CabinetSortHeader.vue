<script setup lang="ts">
import { computed } from 'vue'
import { useCabinetStore } from '../stores/cabinet'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

const cabinet = useCabinetStore()
const columns = computed(() => [
  { key: 'name', label: tr('名称') },
  { key: 'size', label: tr('大小') },
  { key: 'mtime', label: tr('修改时间') }
] as const)
</script>

<template>
  <div class="sort-header" role="group" :aria-label="tr('文件排序')">
    <slot />
    <button
      v-for="column in columns" :key="column.key" type="button"
      :class="column.key"
      :aria-pressed="cabinet.sortOrder?.key === column.key"
      :aria-description="cabinet.sortOrder?.key === column.key
        ? (cabinet.sortOrder.direction === 'asc' ? tr('当前为升序，再次点击降序排列') : tr('当前为降序，再次点击升序排列'))
        : undefined"
      @click="cabinet.sortBy(column.key)"
    >
      {{ column.label }}
      <PantryIcon v-if="cabinet.sortOrder?.key === column.key"
        :name="cabinet.sortOrder.direction === 'asc' ? 'chevron-up' : 'chevron-down'" :size="14" />
    </button>
  </div>
</template>

<style scoped>
.sort-header {
  display: flex;
  flex: none;
  align-items: center;
  height: 30px;
  border-bottom: 1px solid var(--line);
  color: var(--text-2);
  font-size: var(--font-xs);
  font-weight: 600;
  white-space: nowrap;
}
button {
  display: flex;
  align-items: center;
  flex-direction: row-reverse;
  gap: 3px;
  height: 100%;
  padding: 0;
  border: 0;
  color: inherit;
  background: transparent;
  font: inherit;
  cursor: pointer;
}
.name { flex: 1; flex-direction: row; }
.size { width: 76px; }
.mtime { width: 104px; }
button:hover, button[aria-pressed="true"] { color: var(--primary-hover); }
button:focus-visible { outline-offset: -2px; }
</style>
