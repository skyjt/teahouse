<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { tr } from '../utils/i18n'
import type { TextNotice } from '../utils/text-delivery'

const props = defineProps<{
  mode: TextNotice | 'source'
  source?: string
  name: string
  group: boolean
  disabledReason?: string
  withAttachments?: boolean
  withReference?: boolean
}>()
const emit = defineEmits<{ close: []; confirm: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const copyFailed = ref(false)
const offer = computed(() => props.mode === 'legacy' || props.mode === 'oversize')
const title = computed(() => {
  if (props.mode === 'source') return tr('查看原文')
  if (props.mode === 'legacy') return props.group ? tr('有成员暂不支持长消息') : tr('对方暂不支持长消息')
  if (props.mode === 'oversize' || props.mode === 'too-large') return tr('文本过长')
  return tr('发送失败')
})
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.source ?? '')
    emit('close')
  } catch { copyFailed.value = true }
}
</script>

<template>
  <dialog ref="dialog" aria-modal="true" aria-labelledby="message-action" :class="{ source: mode === 'source' }"
    @cancel.prevent="emit('close')" @click.stop @keydown.stop>
    <h3 id="message-action">{{ title }}</h3>
    <template v-if="mode === 'source'">
      <pre>{{ source }}</pre>
      <p v-if="copyFailed" role="alert">{{ tr('复制失败，请重试。') }}</p>
    </template>
    <template v-else-if="offer">
      <p v-if="disabledReason" role="status">{{ disabledReason }}</p>
      <template v-else>
        <p>{{ tr('将原文保存为 .txt 附件，发送给「{0}」？', { 0: name }) }}</p>
        <p v-if="group">{{ tr('附件仅发送给在线成员。') }}</p>
        <p v-if="withReference">{{ tr('文本文件不包含引用关系和 @ 提醒。') }}</p>
        <p v-if="withAttachments">{{ tr('输入框里的其他附件也会一起发送。') }}</p>
      </template>
    </template>
    <p v-else-if="mode === 'too-large'">{{ tr('原文超过 1 MiB，请分段发送或自行选择文件。') }}</p>
    <p v-else>{{ tr('草稿已保留，请检查会话状态后重试。') }}</p>
    <footer>
      <button autofocus @click="emit('close')">{{ mode === 'source' ? tr('关闭') : tr('继续编辑') }}</button>
      <button v-if="mode === 'source'" class="action" @click="copy">{{ tr('复制原文') }}</button>
      <button v-else-if="offer && !disabledReason" class="action" @click="emit('confirm')">{{ tr('转为文件发送') }}</button>
    </footer>
  </dialog>
</template>

<style scoped>
dialog {
  width: min(390px, calc(100vw - 40px));
  margin: auto;
  padding: 20px;
  color: var(--text-1);
  background: var(--bg-window);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--shadow-float);
  font-size: var(--font-sm);
}
dialog::backdrop { background: var(--scrim); }
dialog.source { width: min(620px, calc(100vw - 40px)); }
h3 { margin: 0 0 12px; font-size: var(--font-lg); }
pre {
  max-height: 54vh;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
  padding: 12px;
  border-radius: var(--radius-control);
  background: var(--bg-chat);
  font-size: var(--chat-font-size, 15px);
  line-height: 1.5;
}
p { margin-top: 6px; overflow-wrap: anywhere; line-height: 1.6; }
p + p { color: var(--text-2); }
footer { margin-top: 20px; display: flex; gap: 8px; justify-content: flex-end; }
button {
  cursor: pointer;
  min-height: 32px;
  padding: 5px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-window);
  color: inherit;
  font: inherit;
}
button.action { background: var(--primary); border-color: var(--primary); color: var(--on-primary); }
button:enabled:hover { background: var(--surface-hover); }
button.action:enabled:hover { background: var(--primary-hover); }
button:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
button:disabled { opacity: .5; cursor: default; }
</style>
