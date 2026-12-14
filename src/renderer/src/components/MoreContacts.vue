<script setup lang="ts">
import { tr } from '../utils/i18n'

defineProps<{ remaining: number; mixed?: boolean }>()
</script>

<template>
  <button type="button" class="more-contacts recipient-option">
    {{ mixed ? tr('显示更多（还有 {0} 项）', { 0: remaining }) : tr('显示更多联系人（还有 {0} 人）', { 0: remaining }) }}
  </button>
</template>

<style scoped>
.more-contacts {
  width: 100%;
  min-height: 34px;
  border: 0;
  background: transparent;
  color: var(--primary-hover);
  font-size: 12px;
  cursor: pointer;
}
</style>
