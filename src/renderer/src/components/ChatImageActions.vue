<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { tr } from '../utils/i18n'
import { useStickersStore } from '../stores/stickers'
import { sourceToPngBlob } from '../utils/clipboard'
import { RECALL_WINDOW_MS } from '../../../shared/protocol'
import { canRecallAt, formatRecallMenuMeta, isRecallMenuUrgent, recallRemainingMs } from '../utils/recall'
import PantryIcon from './PantryIcon.vue'

const props = withDefaults(defineProps<{
  mediaId: string; mine?: boolean; forwardEnabled?: boolean; recallVisible?: boolean; sentAt?: number; recallDisabledReason?: string
}>(), { sentAt: 0, recallDisabledReason: '' })
const emit = defineEmits<{ forward: []; recall: [] }>()
const stickersStore = useStickersStore()
const menuAt = ref<{ x: number; y: number } | null>(null)
const addTip = ref('')
const addTipKind = ref<'ok' | 'fail'>('ok')
const MENU_WIDTH = 128
const MENU_ITEM_HEIGHT = 32
const MENU_PADDING = 10
const MENU_MARGIN = 8
let addTipTimer: number | undefined
let recallCountdownTimer: number | undefined

const menuHeight = computed(
  () => MENU_PADDING + MENU_ITEM_HEIGHT * (2 + Number(!!props.forwardEnabled) + Number(!!props.recallVisible))
)
const recallNowTs = ref(Date.now())
const recallRemaining = computed(() =>
  recallRemainingMs(recallNowTs.value, props.sentAt, RECALL_WINDOW_MS)
)
const recallMeta = computed(() =>
  formatRecallMenuMeta(recallRemaining.value, props.recallDisabledReason)
)
const recallUrgent = computed(() =>
  isRecallMenuUrgent(recallRemaining.value, props.recallDisabledReason)
)
const recallDisabled = computed(() =>
  !canRecallAt(recallNowTs.value, props.sentAt, RECALL_WINDOW_MS, props.recallDisabledReason)
)

function startRecallCountdownTimer(): void {
  if (recallCountdownTimer !== undefined) return
  recallNowTs.value = Date.now()
  recallCountdownTimer = window.setInterval(() => (recallNowTs.value = Date.now()), 500)
}

function stopRecallCountdownTimer(): void {
  if (recallCountdownTimer === undefined) return
  window.clearInterval(recallCountdownTimer)
  recallCountdownTimer = undefined
}

function onContextMenu(event: MouseEvent): void {
  event.stopPropagation()
  const maxX = Math.max(MENU_MARGIN, window.innerWidth - MENU_WIDTH - MENU_MARGIN)
  const maxY = Math.max(MENU_MARGIN, window.innerHeight - menuHeight.value - MENU_MARGIN)
  menuAt.value = {
    x: Math.max(MENU_MARGIN, Math.min(event.clientX, maxX)),
    y: Math.max(MENU_MARGIN, Math.min(event.clientY, maxY))
  }
}

watch(menuAt, (next) => {
  if (next && props.recallVisible) startRecallCountdownTimer()
  else stopRecallCountdownTimer()
})

async function addToStickers(): Promise<void> {
  menuAt.value = null
  const ok = await stickersStore.addFromTransfer(props.mediaId)
  showTip(ok ? tr('已添加到表情') : tr('添加失败'), ok ? 'ok' : 'fail')
}

async function copyImage(): Promise<void> {
  menuAt.value = null
  try {
    if (!props.mediaId) throw new Error('missing transfer id')
    const source = await window.pantry.fetchStickerSource(props.mediaId)
    if (!source) throw new Error('source unavailable')
    const png = await sourceToPngBlob(source.bytes, source.ext)
    if (!png) throw new Error('png unavailable')
    const ok = await window.pantry.writeImageToClipboard(await png.arrayBuffer())
    if (!ok) throw new Error('clipboard write failed')
    showTip(tr('已复制'), 'ok')
  } catch {
    showTip(tr('复制失败'), 'fail')
  }
}

function showTip(text: string, kind: 'ok' | 'fail'): void {
  addTipKind.value = kind
  addTip.value = text
  clearAddTipTimer()
  addTipTimer = window.setTimeout(() => {
    addTip.value = ''
    addTipTimer = undefined
  }, 1500)
}

function forwardImage(): void {
  menuAt.value = null
  emit('forward')
}

function recallImage(): void {
  menuAt.value = null
  emit('recall')
}

function clearAddTipTimer(): void {
  if (addTipTimer !== undefined) {
    window.clearTimeout(addTipTimer)
    addTipTimer = undefined
  }
}

onUnmounted(() => {
  clearAddTipTimer()
  stopRecallCountdownTimer()
})
</script>
<template>
  <div class="img-bubble" :class="{ mine, peer: !mine }" @mouseleave="menuAt = null" @keydown.esc="event => { if (menuAt) { event.stopPropagation(); menuAt = null } }">
    <slot :open-menu="onContextMenu" />
    <div
      v-if="menuAt"
      class="ctx"
      :style="{ left: `${menuAt.x}px`, top: `${menuAt.y}px` }"
      @click.stop
    >
      <button type="button" @click="copyImage">{{ tr('复制') }}</button>
      <button v-if="forwardEnabled" type="button" @click="forwardImage">{{ tr('转发') }}</button>
      <button type="button" @click="addToStickers">{{ tr('添加到表情') }}</button>
      <button
        v-if="props.recallVisible"
        type="button"
        class="danger recall-action"
        :disabled="recallDisabled"
        @click="recallImage"
      >
        <span>{{ tr('撤回') }}</span>
        <span class="recall-action-meta" :class="{ 'is-urgent': recallUrgent }">
          {{ recallMeta }}
        </span>
      </button>
    </div>
    <span
      v-if="addTip"
      class="tip"
      :class="addTipKind"
      role="status"
      aria-live="polite"
    >
      <PantryIcon v-if="addTipKind === 'ok'" name="check" :size="12" class="tip-icon" />
      <span v-else class="tip-mark">!</span>
      <span>{{ addTip }}</span>
    </span>
  </div>
</template>
<style scoped>
.img-bubble {
  position: relative;
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
}
.img-bubble.mine {
  align-items: flex-end;
}
.ctx {
  position: fixed;
  min-width: 128px;
  box-sizing: border-box;
  background: var(--bg-window);
  border: 1px solid var(--line);
  border-radius: 4px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
  padding: 4px;
  z-index: 6;
}
.ctx button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  width: 100%;
  min-height: 32px;
  border: none;
  background: transparent;
  color: var(--text-1);
  text-align: left;
  font-size: 12px;
  padding: 6px 12px;
  border-radius: 4px;
  cursor: pointer;
  white-space: nowrap;
  transition: transform 120ms cubic-bezier(0.23, 1, 0.32, 1);
}
.ctx button:hover {
  background: var(--line);
}
.ctx button.danger {
  color: var(--danger);
}
.ctx button:active:not(:disabled) {
  transform: scale(0.98);
}
.recall-action-meta {
  min-width: 38px;
  color: var(--text-3);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
  text-align: right;
}
.recall-action-meta.is-urgent {
  color: var(--danger);
}
.ctx button:disabled {
  color: var(--text-3);
  cursor: default;
}
.ctx button:disabled:hover {
  background: transparent;
}
.tip {
  position: absolute;
  top: 50%;
  left: calc(100% + 8px);
  --tip-enter-x: -4px;
  transform: translate(0, -50%);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 24px;
  padding: 4px 8px 4px 7px;
  border: 1px solid rgba(var(--primary-rgb), 0.22);
  border-radius: 999px;
  background: var(--bg-window);
  box-shadow: 0 6px 18px rgba(29, 45, 68, 0.14);
  color: var(--primary);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  pointer-events: none;
  white-space: nowrap;
  z-index: 5;
}
.img-bubble.mine .tip {
  left: auto;
  right: calc(100% + 8px);
  --tip-enter-x: 4px;
}
.tip.fail {
  border-color: rgba(229, 72, 77, 0.24);
  color: var(--danger);
}
.tip-icon,
.tip-mark {
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
}
.tip-mark {
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: rgba(229, 72, 77, 0.1);
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
}
@media (prefers-reduced-motion: no-preference) {
  .tip {
    animation: tip-pop 150ms cubic-bezier(0.16, 1, 0.3, 1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .ctx button:active:not(:disabled) {
    transform: none;
  }
}
@keyframes tip-pop {
  from {
    opacity: 0;
    transform: translate(var(--tip-enter-x), -50%) scale(0.96);
  }
  to {
    opacity: 1;
    transform: translate(0, -50%) scale(1);
  }
}
</style>
