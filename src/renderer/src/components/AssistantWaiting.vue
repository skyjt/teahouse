<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import type { AssistantRequest } from '../../../shared/assistant'
import { tr } from '../utils/i18n'

const props = defineProps<{ task: AssistantRequest['task'] }>()
const label = computed(() => {
  switch (props.task) {
    case 'reply': return tr('正在拟回复')
    case 'recap': return tr('正在回顾消息')
    case 'rewrite': return tr('正在整理草稿')
    case 'ask': return tr('正在回答')
  }
})

// 服务无法给出可靠进度。慢请求只显示实际等待时间，不在每秒触发读屏播报。
const started = performance.now()
const elapsed = ref(0)
function tick(): void {
  elapsed.value = Math.floor((performance.now() - started) / 1000)
  timer = setTimeout(tick, 1000)
}
let timer = setTimeout(tick, 6000)
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <span class="assistant-wait" role="status">
    {{ label }}
    <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
    <span v-if="elapsed >= 6" class="elapsed" aria-hidden="true">{{ tr('{0} 秒', { 0: elapsed }) }}</span>
  </span>
</template>

<style scoped>
.assistant-wait { display: inline-flex; align-items: center; gap: 5px; color: var(--primary-hover); }
.dots { display: inline-flex; gap: 3px; }
i { display: block; width: 4px; height: 4px; background: currentColor; border-radius: 50%; }
.elapsed { color: var(--text-2); font-variant-numeric: tabular-nums; white-space: nowrap; }
@media (prefers-reduced-motion: no-preference) {
  i { animation: breathe 1.35s ease-in-out infinite; }
  i:nth-child(2) { animation-delay: .16s; }
  i:nth-child(3) { animation-delay: .32s; }
  @keyframes breathe {
    0%, 70%, 100% { opacity: .35; }
    35% { opacity: 1; transform: translateY(-2px); }
  }
}
</style>
