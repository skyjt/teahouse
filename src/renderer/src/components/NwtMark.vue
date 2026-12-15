<script setup lang="ts">
import { computed } from 'vue'
import { tr } from '../utils/i18n'

const props = defineProps<{ group?: boolean; decorative?: boolean }>()
const label = computed(() => props.decorative ? undefined : tr(props.group ? '内网通群' : '内网通'))
</script>

<template>
  <span class="nwt-mark" role="img" :aria-hidden="decorative || undefined"
    :aria-label="label" :title="label">{{ tr('通') }}</span>
</template>

<style scoped>
.nwt-mark {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 16px;
  height: 16px;
  border-radius: 4px;
  font-size: var(--font-xs);
  font-weight: 400;
  line-height: 16px;
  color: var(--nwt-text);
  background: var(--nwt-bg);
}
</style>
