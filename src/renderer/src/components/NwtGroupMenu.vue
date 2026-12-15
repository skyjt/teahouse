<script setup lang="ts">
import { computed } from 'vue'
import { NButton, NDropdown } from 'naive-ui'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'
const emit = defineEmits<{ native: []; compat: [] }>()
const choices = computed(() => [
  { label: tr('茶话间讨论组'), key: 'native' },
  { label: tr('新建内网通群'), key: 'compat' }
])
</script>
<template>
  <NDropdown trigger="click" placement="bottom-end" :options="choices" @select="key => key === 'compat' ? emit('compat') : emit('native')">
    <NButton class="new-group" size="small" quaternary aria-haspopup="menu" :title="tr('发起群聊')" :aria-label="tr('发起群聊')">
      <PantryIcon name="plus" :size="22" />
    </NButton>
  </NDropdown>
</template>
