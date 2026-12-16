<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NButton } from 'naive-ui'
import { TEXT_TCP_LIMIT } from '../../../shared/protocol'
import { tr } from '../utils/i18n'
import { chatEnterHint } from '../utils/chat-enter'
import { textSizeHint } from '../utils/text-delivery'
import { isImeCompositionKey } from '../utils/ime'
import { markdownEdit, type MarkupAction } from '../utils/markdown-edit'
import { containTab } from '../utils/recipient-dialog'
import { isPlainEscape } from '../utils/escape'
import MarkdownBubble from './MarkdownBubble.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{
  modelValue: string
  busy: boolean
  sending: boolean
  error?: string
  recipient: string
  group: boolean
  canSend: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: string]; send: []; close: [] }>()
const draft = computed({ get: () => props.modelValue, set: text => emit('update:modelValue', text) })
const preview = ref(false)
const composing = ref(false)
const mac = /Mac/i.test(navigator.platform)
const editor = ref<HTMLTextAreaElement | null>(null)
const previewPane = ref<HTMLElement | null>(null)
const dialogRef = ref<HTMLElement | null>(null)
const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
onMounted(focusInput)
onBeforeUnmount(() => {
  if (previousFocus?.isConnected) previousFocus.focus()
})
watch(() => props.busy, busy => {
  if (busy) dialogRef.value?.focus()
  else void nextTick(focusInput)
})
const bytes = computed(() => new TextEncoder().encode(draft.value).length)
const sizeHint = computed(() => textSizeHint(bytes.value))
const ready = computed(() => props.canSend && !props.busy && !!draft.value.trim())
const actions = computed(() => [
  ['heading', tr('标题')], ['bold', tr('加粗')], ['list', tr('列表')],
  ['quote', tr('引用文字')], ['code', tr('代码块')], ['table', tr('表格')]
] as const)

function close(): void {
  if (!props.busy) emit('close')
}

function focusInput(): void {
  if (preview.value) previewPane.value?.focus()
  else editor.value?.focus()
}

function switchTab(showPreview: boolean): void {
  preview.value = showPreview
  void nextTick(focusInput)
}

function insert(action: MarkupAction): void {
  const input = editor.value
  if (!input || props.busy || composing.value) return
  const edit = markdownEdit(input.value, input.selectionStart, input.selectionEnd, action)
  input.focus()
  input.setSelectionRange(edit.from, edit.to)
  // Chromium 会为 insertText 记录一次撤销。直接回写整个 value 会丢失原来的编辑历史。
  if (!document.execCommand('insertText', false, edit.replacement)) {
    input.setRangeText(edit.replacement, edit.from, edit.to)
    draft.value = input.value
  }
  input.setSelectionRange(edit.start, edit.end)
}

function onKey(event: KeyboardEvent): void {
  if (isPlainEscape(event, composing.value)) {
    event.preventDefault()
    close()
    return
  }
  if (event.defaultPrevented || event.altKey || event.shiftKey || isImeCompositionKey(event, composing.value)) return
  if (!event.ctrlKey && !event.metaKey) return
  if (event.key === 'Enter') {
    event.preventDefault()
    if (ready.value && !event.repeat) emit('send')
  } else if (event.key.toLowerCase() === 'b' && !preview.value) {
    event.preventDefault()
    insert('bold')
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="dialog-mask" @mousedown.self="close">
      <section ref="dialogRef" class="formatted-editor dialog-panel" role="dialog" aria-modal="true"
        aria-labelledby="formatted-editor-title" tabindex="-1" @keydown.tab="containTab" @keydown="onKey">
        <header>
          <h3 id="formatted-editor-title">{{ tr('格式化消息') }}</h3>
          <div class="choice-group">
            <button type="button" :aria-pressed="!preview" :disabled="busy" @click="switchTab(false)">{{ tr('编辑') }}</button>
            <button type="button" :aria-pressed="preview" :disabled="busy" @click="switchTab(true)">{{ tr('预览') }}</button>
          </div>
          <button class="icon-control" type="button" :aria-label="tr('关闭')" :title="tr('关闭')" :disabled="busy" @click="close">
            <PantryIcon name="x" :size="18" />
          </button>
        </header>
        <div v-if="!preview" class="tools" role="group" :aria-label="tr('格式化消息')">
          <button v-for="[action, label] in actions" :key="action" type="button" class="icon-control tool-wrap"
            :data-tip="action === 'bold' ? label + (mac ? '  ⌘+B' : '  Ctrl+B') : label" :aria-label="label"
            :disabled="busy" @mousedown.prevent @click="insert(action)">
            <PantryIcon :name="action" :size="20" />
          </button>
        </div>
        <textarea v-show="!preview" ref="editor" v-model="draft" :aria-label="tr('格式化消息')" :disabled="busy"
          @compositionstart="composing = true" @compositionend="composing = false"
          :placeholder="tr('输入消息，支持 Markdown')" tabindex="0" spellcheck="false" />
        <div v-if="preview" ref="previewPane" class="preview" tabindex="0">
          <MarkdownBubble v-if="draft.trim()" :text="draft" />
          <span v-else>{{ tr('暂无内容') }}</span>
        </div>
        <footer>
          <span v-if="error || !canSend" class="count over" role="alert">{{ error || tr('你已不在该讨论组，无法发言') }}</span>
          <span v-else class="recipient" :title="tr('发送给 {0}', { 0: recipient })">
            <PantryIcon :name="group ? 'users' : 'chat'" size="inline" /><span class="truncate">{{ recipient }}</span>
          </span>
          <span v-if="sizeHint && !error && canSend" class="count" :class="{ over: bytes > TEXT_TCP_LIMIT }">{{ sizeHint }}</span>
          <NButton type="primary" :disabled="!ready" :loading="sending" :title="chatEnterHint('ctrlEnter', mac)"
            :aria-keyshortcuts="mac ? 'Meta+Enter' : 'Control+Enter'" @click="emit('send')">{{ tr('发送') }}</NButton>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.formatted-editor {
  width: min(640px, calc(100vw - 48px));
  height: min(472px, calc(100vh - 48px));
  display: flex;
  flex-direction: column;
  background: var(--bg-window);
  color: var(--text-1);
  overflow: hidden;
  outline: none;
}
header, footer, .tools, .recipient { display: flex; align-items: center; }
header { padding: 12px 14px 10px 20px; border-bottom: 1px solid var(--line); gap: 12px; }
h3 { font-size: var(--font-lg); margin-right: auto; }
.choice-group > button { padding: 0 14px; }
.tools { padding: 6px 14px; gap: 4px; background: var(--bg-list); }
.tools button:nth-child(3), .tools button:nth-child(5) { margin-inline-start: 10px; }
textarea, .preview {
  flex: 1;
  min-height: 0;
  padding: 14px 20px;
  overflow: auto;
  font-size: var(--chat-font-size, 15px);
  line-height: 1.55;
  tab-size: 4;
  color: inherit;
  background: transparent;
  border: none;
  resize: none;
}
textarea:focus, .preview:focus { outline: none; }
textarea::placeholder, .preview > span { color: var(--text-placeholder); }
footer { border-top: 1px solid var(--line); padding: 12px 20px; gap: 14px; }
.recipient { gap: 6px; min-width: 0; margin-inline-end: auto; color: var(--text-2); font-size: var(--font-sm); }
.recipient .pantry-icon, .count { flex: none; }
footer .n-button { min-width: 80px; margin-inline-start: auto; }
.count:not([role]) + .n-button { margin-inline-start: 0; }
.count { color: var(--text-3); font-size: var(--font-xs); font-variant-numeric: tabular-nums; }
.count[role] { flex: 1; }
.over { color: var(--danger); }
@media (max-height: 530px) {
  header, footer { padding-block: 8px; }
  .tools { padding-block: 3px; }
}
</style>
