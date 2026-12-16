import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { isImeCompositionKey } from './ime'
import { tr } from './i18n'

export const INPUT_LINE_HEIGHT = 24
export const INPUT_MIN_H = INPUT_LINE_HEIGHT + 2 * 6
const MAX_EXTRA_LINES = 5
const DRAG_THRESHOLD = 4
const INPUT_MAX_H = 320
const INPUT_HEIGHT_KEY = 'chat-input-height-v2'

function readStoredInputHeight(): number {
  try {
    const saved = localStorage.getItem(INPUT_HEIGHT_KEY)
    const v = Number(saved ?? localStorage.getItem('chat-input-height'))
    // 早期默认 72px，历次单行下限为 48、44、40px。保留其余手动高度。
    if (saved == null && [44, 48, 72].includes(v)) return INPUT_MIN_H
    if (v === 40) return INPUT_MIN_H
    if (v >= INPUT_MIN_H && v <= INPUT_MAX_H) return v
  } catch {
    /* localStorage 不可用时退默认值 */
  }
  return INPUT_MIN_H
}

/** scrollHeight 不会低于当前高度。测量时临时收至单行，避免滚动条占宽影响折行。 */
function contentHeight(editor: HTMLElement): number {
  // Chromium 不把 contenteditable 文本节点结尾的换行算成下一行，textarea 已包含。
  const trailingLine = editor.tagName === 'DIV' && editor.lastChild?.nodeValue?.endsWith('\n')
  const { height, overflowY } = editor.style
  editor.style.height = INPUT_MIN_H + 'px'
  editor.style.overflowY = 'hidden'
  const measured = editor.scrollHeight + (trailingLine ? INPUT_LINE_HEIGHT : 0)
  editor.style.height = height
  editor.style.overflowY = overflowY
  // scrollHeight 按整数像素返回，非整数缩放下按整行吸附，避免一行多出 1px 或两行被判作一行。
  const extraLines = Math.round((measured - INPUT_MIN_H) / INPUT_LINE_HEIGHT)
  return INPUT_MIN_H + Math.max(0, Math.min(MAX_EXTRA_LINES, extraLines)) * INPUT_LINE_HEIGHT
}

/** 手动高度是用户选择的下限，草稿临时撑高的部分不写入偏好。 */
export function useChatInputResize(draft: Ref<string>) {
  const inputShell = shallowRef<HTMLElement | null>(null)
  const preferredHeight = ref(readStoredInputHeight())
  const autoHeight = ref(INPUT_MIN_H)
  const inputShellHeight = computed(() => Math.max(preferredHeight.value, autoHeight.value))
  const multiline = computed(() => inputShellHeight.value >= INPUT_MIN_H + INPUT_LINE_HEIGHT)
  let cancelResize: (() => void) | undefined

  function getEditor(): HTMLElement | null | undefined {
    return inputShell.value?.querySelector<HTMLElement>('.input, .win7-chat-editor')
  }

  function focusEditor(): void {
    getEditor()?.focus()
  }

  watch(inputShell, (shell, _, cleanup) => {
    autoHeight.value = INPUT_MIN_H
    if (!shell) return
    let frame: number | undefined
    let width = 0
    let composing = false

    function measure(): void {
      if (!draft.value && !composing) {
        autoHeight.value = INPUT_MIN_H
        return
      }
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        frame = undefined
        if (!draft.value && !composing) return
        const editor = getEditor()
        if (editor) autoHeight.value = contentHeight(editor)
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
    const stop = watch(draft, measure, { immediate: true, flush: 'post' })
    cleanup(() => {
      stop()
      observer.disconnect()
      shell.removeEventListener('compositionstart', start)
      shell.removeEventListener('compositionend', end)
      shell.removeEventListener('input', measure)
      if (frame !== undefined) cancelAnimationFrame(frame)
    })
  }, { flush: 'post' })

  function setHeight(height: number): void {
    const rounded = Math.round(height)
    preferredHeight.value = rounded <= INPUT_MIN_H + DRAG_THRESHOLD ? INPUT_MIN_H : Math.min(INPUT_MAX_H, rounded)
  }

  function saveHeight(): void {
    try {
      localStorage.setItem(INPUT_HEIGHT_KEY, String(preferredHeight.value))
    } catch {
      /* 忽略写入失败，仅本次会话生效 */
    }
  }

  function resetHeight(): void {
    cancelResize?.()
    preferredHeight.value = INPUT_MIN_H
    saveHeight()
  }

  function resizeByKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        isImeCompositionKey(event, false) || !['ArrowUp', 'ArrowDown', 'Home'].includes(event.key)) return
    event.preventDefault()
    if (event.key === 'Home') return resetHeight()
    setHeight(event.key === 'ArrowUp' ? inputShellHeight.value + 12 : preferredHeight.value - 12)
    saveHeight()
  }

  function startInputResize(e: PointerEvent): void {
    if (e.button > 0) return
    e.preventDefault()
    cancelResize?.()
    const startY = e.clientY
    const startH = inputShellHeight.value
    const startMin = preferredHeight.value

    function move(ev: PointerEvent): void {
      const delta = startY - ev.clientY
      // 多行草稿自动撑高时，轻微抖动不能把整个草稿高度保存成下限。
      if (Math.abs(delta) <= DRAG_THRESHOLD) {
        preferredHeight.value = startMin
        return
      }
      const next = startH + delta
      setHeight(delta > 0 ? next : Math.min(startMin, next))
    }
    function cleanup(): void {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      cancelResize = undefined
    }
    function cancel(): void {
      cleanup()
      preferredHeight.value = startMin
    }
    function finish(): void {
      cleanup()
      if (preferredHeight.value !== startMin) saveHeight()
    }

    cancelResize = cancel
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
  }

  const inputResizer = computed(() => ({
    role: 'separator',
    tabindex: 0,
    title: tr('拖动调整输入框高度，双击恢复默认'),
    'aria-label': tr('调整输入框高度，上下方向键调节，Home 恢复默认'),
    'aria-orientation': 'horizontal' as const,
    'aria-valuemin': INPUT_MIN_H,
    'aria-valuemax': INPUT_MAX_H,
    'aria-valuenow': inputShellHeight.value,
    onPointerdown: startInputResize,
    onDblclick: resetHeight,
    onKeydown: resizeByKey
  }))
  onScopeDispose(() => cancelResize?.())
  return { inputShellHeight, inputResizer, inputShell, multiline, focusEditor }
}
