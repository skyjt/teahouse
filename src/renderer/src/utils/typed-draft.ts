import { computed, watch, type Ref } from 'vue'

// 只保留当前输入框的来源标志，不保存按键、输入内容或草稿副本。
export function useTypedDraft(
  draft: Ref<string>,
  composing: Ref<boolean>,
  context: () => { revision: number } | undefined
) {
  const current = computed(context)
  let typed = false
  let pending = false
  let ime = false
  let finishing = false
  let compositionLength = 0

  function reset(): void {
    typed = pending = ime = finishing = false
    compositionLength = 0
  }

  // 任何非原生输入的写入（含发送失败恢复、助手写入和切换会话）都不能靠再打几个字变成手写。
  watch(current, reset, { flush: 'sync' })
  watch(() => current.value && draft.value, () => {
    if (!pending && !finishing) reset()
  }, { flush: 'sync' })
  watch(composing, active => {
    if (!active) ime = finishing = false
  }, { flush: 'sync' })

  function canStart(event: Event): boolean {
    if (!current.value || !event.isTrusted || (draft.value && !typed)) return false
    const editor = event.target as HTMLTextAreaElement | null
    // 自动填充可能只改控件，未同步到草稿。Win7 的 contenteditable 没有 value。
    return (editor?.value ?? editor?.textContent) === draft.value
  }

  function start(event: Event): void {
    ime = canStart(event)
    typed = pending = false
    compositionLength = 0
  }

  function end(event: Event): void {
    // 先于 Vue 的 v-model 合成 input 和 Win7 的 syncFromDom 执行。
    // Electron 22 可能仅把最后的 compositionend 标记为合成事件。
    // 仍须有可信的开始及完整的 beforeinput/input，且最终上屏长度未变。
    const length = (event as CompositionEvent).data?.length
    finishing = ime && typed && !pending && (event.isTrusted || (compositionLength > 0 && length === compositionLength))
    if (!finishing) reset()
  }

  function manual(event: InputEvent): boolean {
    if (!event.isTrusted || event.dataTransfer) return false
    if (composing.value) return ime && event.isComposing && event.inputType === 'insertCompositionText'
    return (event.inputType === 'insertText' && event.data?.length === 1) ||
      event.inputType === 'deleteContentBackward' || event.inputType === 'deleteContentForward'
  }

  function before(event: Event): void {
    if (!current.value) return
    pending = manual(event as InputEvent) && (composing.value || canStart(event))
    typed = false
    if (!pending) reset()
  }

  function input(event: Event): void {
    if (finishing) return
    if (!pending || !manual(event as InputEvent)) return reset()
    pending = false
    typed = true
    if (ime) compositionLength = (event as InputEvent).data?.length ?? 0
  }

  return {
    start, end, before, input, reset,
    revision: () => typed && !composing.value ? current.value?.revision : undefined
  }
}
