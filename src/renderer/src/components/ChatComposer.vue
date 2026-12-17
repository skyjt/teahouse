<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, toRef } from 'vue'
import type { usePendingAttachments } from '../utils/pending-attachments'
import { chatFontSize } from '../utils/appearance'
import { INPUT_MIN_H, useChatInputResize } from '../utils/chat-input-resize'
import { isPlainEscape } from '../utils/escape'
import { useMenuDismiss } from '../utils/use-menu-dismiss'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

const PendingAttachments = defineAsyncComponent(() => import('./PendingAttachments.vue'))
const props = defineProps<{
  draft: string
  composing: boolean
  disabled: boolean
  attachments: ReturnType<typeof usePendingAttachments>
  hint?: string
}>()
const emit = defineEmits<{ send: []; tools: []; cancelAttachments: [] }>()
const { inputShell, inputShellHeight, lineHeight, multiline, focusEditor } = useChatInputResize(toRef(props, 'draft'), chatFontSize)
const { items, busy: sending, failed, selecting } = props.attachments
const showSend = computed(() => sending.value || items.value.length > 0 || !!props.draft.trim())
const sendLabel = computed(() => {
  if (sending.value) return tr('正在发送…')
  return items.value.length ? tr('发送（{0}）', { 0: items.value.length }) : tr('发送')
})
const open = ref(false)
const scope = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const toolbar = ref<HTMLElement | null>(null)
useMenuDismiss(scope, open)

function focusFromBackground(event: MouseEvent): void {
  if (!(event.target as Element).closest('button, input, label, dialog, .input-shell')) focusEditor()
}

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
  <div class="input-bar" :class="{ multiline: multiline || items.length }"
    :style="{ '--composer-row': INPUT_MIN_H + 'px', '--composer-line': lineHeight + 'px' }">
    <slot name="assistant" :toolsOpen="open" />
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
    <div class="input-well" @click="focusFromBackground">
      <PendingAttachments v-if="items.length" v-model:selecting="selecting"
        :items="items" :busy="sending" :failed="failed"
        @remove-many="attachments.removeMany"
        @remove="attachments.remove($event); focusEditor()"
        @cancel="emit('cancelAttachments')" />
      <div ref="inputShell" class="input-shell" :style="{ height: inputShellHeight + 'px' }"><slot /></div>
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
<style>
/* 普通和兼容会话共用输入栏，工具和表情插槽也在 .input-bar 内。 */
.input-bar {
  --composer-pad: calc((var(--composer-row) - var(--composer-line)) / 2);
  position: relative;
  display: flex;
  align-items: flex-end;
  gap: 10px;
  min-height: var(--composer-row);
}
/* 间隙可以直接滚动和选取下面的消息，只有控件和弹层接收指针事件。 */
.input-bar > * { pointer-events: auto; }
.input-bar .composer-action, .input-bar .input-well {
  background: var(--bubble-peer);
  box-shadow: 0 0 0 1px var(--bg-chat), var(--shadow-soft);
}
/* 小窗口里展开面板时，给表情列表预留两排空间。 */
.input-bar:has(button[aria-expanded="true"]) { max-height: calc(100vh - 304px); }
.input-bar .input-well {
  position: relative;
  display: flex;
  flex-direction: column;
  align-self: stretch;
  flex: 1;
  min-width: 0;
  border-radius: var(--radius-pill);
  cursor: text;
}
.input-bar.multiline .input-well { border-radius: var(--radius-overlay); }
.input-bar .input-well:focus-within { background: var(--primary-weak); }
.input-bar .input-shell { position: relative; min-height: var(--composer-row); margin: 0 calc(6px + var(--composer-row)) 0 14px; }
.input-bar :is(.tool-scope, .send-wrap, .emoji-scope) {
  display: grid;
  place-items: center;
  flex: none;
  height: var(--composer-row);
}
.input-bar .send-wrap { position: absolute; bottom: 0; right: 0; width: var(--composer-row); }
/* 保留编辑器宽度，避免中文上屏或清空草稿时重新折行。 */
.input-bar .send-wrap.is-empty { visibility: hidden; }
.input-bar .composer-action { width: var(--composer-row); height: var(--composer-row); }
.input-bar :is(.composer-action, .send) { position: relative; border-radius: 50%; }
/* 两侧按钮和内嵌发送箭头均保留 44px 点击范围。 */
.input-bar :is(.composer-action, .send)::before { content: ''; position: absolute; inset: -4px; }
.input-bar .send::before { inset: -8px; }
.input-bar .composer-action:is(:enabled:hover, [aria-expanded="true"]) {
  background: var(--surface-selected);
  color: var(--primary-hover);
}
/* 面板锚定在整行输入区上方，预留标题栏、底部外距和面板间距。 */
.input-bar .toolbar, .input-bar .emoji-scope .panel {
  position: absolute;
  bottom: calc(100% + 12px);
  max-height: calc(100vh - 100% - 108px);
  overflow-y: auto;
  z-index: 8;
}
.input-bar .toolbar {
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
.input-bar .toolbar button {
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
.input-bar .toolbar button:enabled:hover { background: var(--surface-hover); }
.input-bar .toolbar button:focus-visible { outline-offset: -2px; }
.input-bar .toolbar button:disabled { color: var(--text-3); cursor: default; opacity: .75; }
.input-bar .send-wrap::after { left: auto; right: 0; transform: none; max-width: min(310px, 44vw); }
.input-bar .send-wrap:not(:has(:focus-visible)):not(:hover)::before,
.input-bar .send-wrap:not(:has(:focus-visible)):not(:hover)::after { opacity: 0; transition-delay: 0s; }
.input-bar .send {
  width: 28px;
  height: 28px;
  background: var(--send-idle-bg);
  color: var(--bg-window);
}
.input-bar .send:enabled:is(:hover, :focus-visible, :active) {
  background: var(--bubble-mine);
  color: var(--bubble-mine-text);
}
html[data-theme="dark"] .input-bar .send:enabled:is(:hover, :focus-visible, :active) {
  background: var(--primary);
  color: var(--on-primary);
}
.input-bar .send:enabled:active { transform: scale(.96); }
@media (forced-colors: active) {
  .input-bar .input-well { outline: 1px solid CanvasText; outline-offset: -1px; }
  .input-bar .input-well:focus-within { outline: 2px solid Highlight; outline-offset: -2px; }
}
</style>
