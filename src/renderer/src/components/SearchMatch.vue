<script setup lang="ts">
import { computed } from 'vue'
import type { createSearchHighlight, SearchField } from '../utils/search-highlight'

const props = defineProps<{
  text: string
  highlight: ReturnType<typeof createSearchHighlight>
  field?: SearchField
}>()
const parts = computed(() => props.highlight(props.text, props.field))
</script>

<template>
  <!-- 单行结果先省略匹配词两侧。会话历史的多行摘要和表情继续按原文换行。 -->
  <span v-if="!$slots.default && parts.length > 1 && !parts[0].matched && !/[\r\n]/.test(text)" class="match-line">
    <span>{{ parts[0].text }}</span>
    <mark class="search-match">{{ parts[1].text }}</mark>
    <span v-if="parts.length > 2">
      <template v-for="(part, i) in parts.slice(2)" :key="i">
        <mark v-if="part.matched" class="search-match">{{ part.text }}</mark>
        <template v-else>{{ part.text }}</template>
      </template>
    </span>
  </span>
  <template v-else>
    <template v-for="(part, i) in parts" :key="i">
      <mark v-if="part.matched" class="search-match">
        <slot :text="part.text">{{ part.text }}</slot>
      </mark>
      <slot v-else :text="part.text">{{ part.text }}</slot>
    </template>
  </template>
</template>

<style scoped>
.match-line { display: inline-flex; max-width: 100%; vertical-align: bottom; }
.match-line > * { overflow: hidden; white-space: pre; text-overflow: ellipsis; }
.match-line > mark { flex: none; max-width: 100%; }
</style>
