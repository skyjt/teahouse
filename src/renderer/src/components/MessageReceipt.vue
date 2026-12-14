<script setup lang="ts">
import { computed } from 'vue'
import { messageTime } from '../utils/time'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ label: string; at: number; acknowledged: boolean }>()
const detail = computed(() => [messageTime(props.at), props.label].filter(Boolean).join(' · '))
</script>

<template>
  <small class="text-receipt" tabindex="0" role="img" :aria-label="detail">
    <span class="receipt-detail" aria-hidden="true">{{ detail }}</span>
    <PantryIcon :name="acknowledged ? 'check-double' : 'check'" :size="16" />
  </small>
</template>
