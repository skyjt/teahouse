import { computed, ref, shallowRef, watch, type Ref } from 'vue'

export const INPUT_MIN_H = 36
const MAX_EXTRA_LINES = 5

/** scrollHeight 不会低于当前高度。测量时临时收至单行，避免滚动条占宽影响折行。 */
function contentHeight(editor: HTMLElement, lineHeight: number): number {
  // Chromium 不把 contenteditable 文本节点结尾的换行算成下一行，textarea 已包含。
  const trailingLine = editor.tagName === 'DIV' && editor.lastChild?.nodeValue?.endsWith('\n')
  const { height, overflowY } = editor.style
  editor.style.height = INPUT_MIN_H + 'px'
  editor.style.overflowY = 'hidden'
  const measured = editor.scrollHeight + (trailingLine ? lineHeight : 0)
  editor.style.height = height
  editor.style.overflowY = overflowY
  // scrollHeight 按整数像素返回，非整数缩放下按整行吸附，避免一行多出 1px 或两行被判作一行。
  const extraLines = Math.round((measured - INPUT_MIN_H) / lineHeight)
  return INPUT_MIN_H + Math.max(0, Math.min(MAX_EXTRA_LINES, extraLines)) * lineHeight
}

/** 单行与两侧按钮等高，超过六行在编辑器内部滚动。 */
export function useChatInputResize(draft: Ref<string>, fontSize: Ref<number>) {
  // 1.5 倍行高向上取偶数，单行时上下留白始终是整数像素。
  const lineHeight = computed(() => Math.ceil(fontSize.value * 1.5 / 2) * 2)
  const inputShell = shallowRef<HTMLElement | null>(null)
  const inputShellHeight = ref(INPUT_MIN_H)
  const multiline = computed(() => inputShellHeight.value > INPUT_MIN_H)

  function getEditor(): HTMLElement | null | undefined {
    return inputShell.value?.querySelector<HTMLElement>('.input, .win7-chat-editor')
  }

  function focusEditor(): void {
    getEditor()?.focus()
  }

  watch(inputShell, (shell, _, cleanup) => {
    inputShellHeight.value = INPUT_MIN_H
    if (!shell) return
    let frame: number | undefined
    let width = 0
    let composing = false

    function measure(): void {
      if (!draft.value && !composing) {
        inputShellHeight.value = INPUT_MIN_H
        return
      }
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        frame = undefined
        if (!draft.value && !composing) return
        const editor = getEditor()
        if (editor) inputShellHeight.value = contentHeight(editor, lineHeight.value)
      })
    }

    // 合成期间 v-model 尚未更新，直接按编辑器内正在组词的内容计算。
    const start = () => { composing = true }
    const end = () => { composing = false; measure() }
    shell.addEventListener('compositionstart', start)
    shell.addEventListener('compositionend', end)
    shell.addEventListener('input', measure)
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return
      width = entry.contentRect.width
      measure()
    })
    observer.observe(shell)
    const stop = watch([draft, fontSize], measure, { immediate: true, flush: 'post' })
    cleanup(() => {
      stop()
      observer.disconnect()
      shell.removeEventListener('compositionstart', start)
      shell.removeEventListener('compositionend', end)
      shell.removeEventListener('input', measure)
      if (frame !== undefined) cancelAnimationFrame(frame)
    })
  }, { flush: 'post' })

  return { inputShellHeight, inputShell, lineHeight, multiline, focusEditor }
}
