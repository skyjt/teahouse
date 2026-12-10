<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import type { NudgeResult } from '../../../shared/ipc'
import { NUDGE_MIN_INTERVAL_MS } from '../../../shared/protocol'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ online: boolean; send: () => Promise<NudgeResult> }>()
const sending = ref(false)
const remaining = ref(0)
const feedback = ref('')
let timer: ReturnType<typeof setInterval> | undefined
let hideFeedback: ReturnType<typeof setTimeout> | undefined
let mounted = true
const tip = computed(() => !props.online ? tr('对方离线，无法震动') : remaining.value > 0
  ? tr('{0} 秒后可再震动', { 0: remaining.value }) : tr('窗口震动'))

function cooldown(ms: number): void {
  const end = Date.now() + ms
  clearInterval(timer)
  function tick(): void {
    remaining.value = Math.max(0, Math.ceil((end - Date.now()) / 1000))
    if (!remaining.value) clearInterval(timer)
  }
  timer = setInterval(tick, 250)
  tick()
}

async function send(): Promise<void> {
  if (!props.online || sending.value || remaining.value) return
  sending.value = true
  feedback.value = ''
  clearTimeout(hideFeedback)
  try {
    const result = await props.send()
    if (!mounted) return
    if (result.ok || result.reason !== 'invalid') cooldown(result.retryAfterMs ?? NUDGE_MIN_INTERVAL_MS)
    if (!result.ok) feedback.value = result.reason === 'rate-limited'
      ? tr('太频繁，{0} 秒后再试', { 0: remaining.value })
      : tr(result.reason === 'undelivered' ? '对方暂时无响应' : '当前会话无法震动')
  } catch {
    if (mounted) feedback.value = tr('对方暂时无响应')
  } finally {
    sending.value = false
    if (mounted && feedback.value) hideFeedback = setTimeout(() => { feedback.value = '' }, 3000)
  }
}
onBeforeUnmount(() => { mounted = false; clearInterval(timer); clearTimeout(hideFeedback) })
</script>

<template>
  <span class="tool-wrap" :data-tip="tip">
    <button class="icon-control tool" type="button" :aria-label="tr('窗口震动')" :aria-description="tip"
      :disabled="!online || sending || remaining > 0" @click="send"><PantryIcon name="nudge" size="action" /></button>
  </span>
  <span v-if="feedback" class="nudge-feedback warn" role="status">{{ feedback }}</span>
</template>

<style src="../styles/chat-tool-tip.css"></style>
<style scoped>
.nudge-feedback {
  min-width: 0;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--primary);
}
.nudge-feedback.warn {
  color: var(--danger);
}
</style>
