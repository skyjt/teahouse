<script setup lang="ts">
import { computed, nextTick, ref, toRef } from 'vue'
import { INPUT_MIN_H, useChatInputResize } from '../utils/chat-input-resize'
import { isPlainEscape } from '../utils/escape'
import { useMenuDismiss } from '../utils/use-menu-dismiss'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{
  draft: string
  composing: boolean
  disabled: boolean
  sending: boolean
  count: number
  hint?: string
}>()
const emit = defineEmits<{ send: []; tools: [] }>()
const { inputShell, inputShellHeight, inputResizer, multiline, focusEditor } = useChatInputResize(toRef(props, 'draft'))
const showSend = computed(() => props.sending || props.count > 0 || !!props.draft.trim())
const sendLabel = computed(() => {
  if (props.sending) return tr('正在发送…')
  return props.count ? tr('发送（{0}）', { 0: props.count }) : tr('发送')
})
const open = ref(false)
const scope = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const toolbar = ref<HTMLElement | null>(null)
useMenuDismiss(scope, open)

function close(): void {
  if (toolbar.value?.contains(document.activeElement)) trigger.value?.focus({ preventScroll: true })
  open.value = false
}

function toggle(event: MouseEvent): void {
  if (open.value) return close()
  emit('tools')
  open.value = true
  if (event.detail === 0) void nextTick(() => toolbar.value?.querySelector<HTMLButtonElement>('button:enabled')?.focus())
}

function navigate(event: KeyboardEvent): void {
  if (!open.value) return
  if (isPlainEscape(event, props.composing)) {
    event.preventDefault()
    event.stopPropagation()
    close()
    return
  }
  if (event.isComposing || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const buttons = Array.from(toolbar.value?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])
  if (!buttons.length) return
  event.preventDefault()
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const step = event.key === 'ArrowDown' ? 1 : -1
  if (event.key === 'Home' || (index < 0 && step > 0)) buttons[0].focus()
  else if (event.key === 'End' || index < 0) buttons[buttons.length - 1].focus()
  else buttons[(index + step + buttons.length) % buttons.length].focus()
}
</script>

<template>
  <div class="input-resizer" v-bind="inputResizer"></div>
  <div class="input-bar" :class="{ multiline }"
    :style="{ '--composer-row': INPUT_MIN_H + 'px', height: inputShellHeight + 'px' }">
    <div v-if="$slots.tools" ref="scope" class="tool-scope" @keydown="navigate">
      <button ref="trigger" type="button" class="icon-control composer-action composer-plus"
        :title="tr('消息工具')" :aria-label="tr('消息工具')" :aria-expanded="open"
        aria-controls="composer-tools" @click="toggle">
        <PantryIcon name="plus" size="action" />
      </button>
      <!-- 收起时保留窗口震动的倒计时，避免重复触发。 -->
      <div id="composer-tools" v-show="open" ref="toolbar" class="toolbar" role="toolbar"
        aria-orientation="vertical" :aria-label="tr('消息工具')"
        @click="($event.target as Element).closest('button:enabled') && close()">
        <slot name="tools" />
      </div>
    </div>
    <div class="input-well" @click.self="focusEditor">
      <div ref="inputShell" class="input-shell"><slot /></div>
      <span v-if="hint" id="composer-send-hint" hidden>{{ hint }}</span>
      <span class="send-wrap" :class="{ 'tool-wrap': hint, 'is-empty': !showSend }" :data-tip="sending ? sendLabel : hint">
        <button type="button" class="icon-control send" :aria-label="sendLabel" :aria-busy="sending"
          :aria-describedby="hint ? 'composer-send-hint' : undefined"
          :disabled="disabled" @click="focusEditor(); emit('send')">
          <PantryIcon :name="sending ? 'loader' : 'send'" :class="{ spin: sending }" :size="20" />
        </button>
      </span>
    </div>
    <slot name="emoji" />
  </div>
</template>

<style src="../styles/chat-tool-tip.css"></style>
<style scoped>
.input-resizer {
  position: absolute;
  inset: -10px 0 auto;
  height: 8px;
  cursor: ns-resize;
  touch-action: none;
  user-select: none;
}
.input-resizer:focus-visible { outline: 2px solid var(--primary); outline-offset: -1px; }
.input-bar {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: var(--composer-row);
}
/* 拖高后仍只够一行时整行居中，能放下两行后让按钮跟随末行。 */
.input-bar.multiline { align-items: flex-end; }
/* 小窗口里手动拉高至上限时，临时腾出两排表情的位置。收起后恢复用户高度。 */
.input-bar:has(button[aria-expanded="true"]) { max-height: calc(100vh - 304px); }
.input-well {
  display: flex;
  align-items: inherit;
  flex: 1;
  min-width: 0;
  height: 100%;
  border-radius: var(--radius-pill);
  background: var(--bubble-peer);
  cursor: text;
}
.multiline .input-well { border-radius: var(--radius-overlay); }
.input-well:focus-within { box-shadow: inset 0 0 0 1px rgba(var(--primary-rgb), .12); }
.input-shell { position: relative; flex: 1; min-width: 0; height: var(--composer-row); margin: 0 6px 0 16px; }
.multiline .input-shell { height: 100%; }
.tool-scope, .send-wrap, .input-bar :deep(.emoji-scope) {
  display: grid;
  place-items: center;
  flex: none;
  height: var(--composer-row);
}
.send-wrap { width: var(--composer-row); }
/* 保留编辑器宽度，避免中文上屏或清空草稿时重新折行。 */
.send-wrap.is-empty { visibility: hidden; }
.input-bar :deep(.composer-action) {
  width: var(--composer-row);
  height: var(--composer-row);
  background: var(--bubble-peer);
}
.input-bar :deep(.composer-action), .send { position: relative; border-radius: 50%; }
/* 两侧按钮和内嵌发送箭头均保留 44px 点击范围。 */
.input-bar :deep(.composer-action)::before, .send::before { content: ''; position: absolute; inset: -2px; }
.send::before { inset: -7px; }
.input-bar :deep(.composer-action:is(:enabled:hover, [aria-expanded="true"])) {
  background: var(--surface-selected);
  color: var(--primary-hover);
}
/* 面板以整行输入区为锚点，避开顶部拖动热区。预留标题栏、底部外距和面板间距。 */
.toolbar, .input-bar :deep(.emoji-scope .panel) {
  position: absolute;
  bottom: calc(100% + 12px);
  max-height: calc(100vh - 100% - 108px);
  overflow-y: auto;
  z-index: 8;
}
.toolbar {
  left: 0;
  width: max-content;
  min-width: 164px;
  max-width: 270px;
  padding: 5px;
  border-radius: var(--radius-panel);
  border: 1px solid var(--line);
  box-shadow: var(--shadow-float);
  background: var(--material-strong);
}
.toolbar :deep(button) {
  width: 100%;
  min-height: 35px;
  padding: 6px 12px;
  display: flex;
  align-items: center;
  gap: 10px;
  background: transparent;
  border: none;
  border-radius: var(--radius-control);
  font: inherit;
  font-size: var(--font-sm);
  color: var(--text-1);
  text-align: start;
  cursor: pointer;
}
.toolbar :deep(button:enabled:hover) { background: var(--surface-hover); }
.toolbar :deep(button:focus-visible) { outline-offset: -2px; }
.toolbar :deep(button:disabled) { color: var(--text-3); cursor: default; opacity: .75; }
.send-wrap::after { left: auto; right: 0; transform: none; max-width: min(310px, 44vw); }
.send-wrap:not(:has(:focus-visible)):not(:hover)::before,
.send-wrap:not(:has(:focus-visible)):not(:hover)::after { opacity: 0; transition-delay: 0s; }
.send {
  width: 30px;
  height: 30px;
  background: var(--send-idle-bg);
  color: var(--bg-window);
}
.send:enabled:is(:hover, :focus-visible, :active) {
  background: var(--bubble-mine);
  color: var(--bubble-mine-text);
}
html[data-theme="dark"] .send:enabled:is(:hover, :focus-visible, :active) {
  background: var(--primary);
  color: var(--on-primary);
}
.send:enabled:active { transform: scale(.96); }
@media (forced-colors: active) {
  .input-well { outline: 1px solid CanvasText; }
  .input-well:focus-within { outline: 2px solid Highlight; }
}
</style>
