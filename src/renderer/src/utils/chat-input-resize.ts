import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { isImeCompositionKey } from './ime'
import { tr } from './i18n'

const LINE_HEIGHT = 24
export const INPUT_MIN_H = LINE_HEIGHT + 2 * 8
const INPUT_AUTO_MAX_H = INPUT_MIN_H + 5 * LINE_HEIGHT
const INPUT_MAX_H = 320
const INPUT_HEIGHT_KEY = 'chat-input-height-v2'

function readStoredInputHeight(): number {
  try {
    // 旧版 44px 是单行下限，新版手动调到 44px 时仍应记住。
    const saved = localStorage.getItem(INPUT_HEIGHT_KEY)
    const v = Number(saved ?? localStorage.getItem('chat-input-height'))
    if (saved == null && v === 44) return INPUT_MIN_H
    if (Number.isFinite(v) && v >= INPUT_MIN_H && v <= INPUT_MAX_H) return v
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
  const measured = editor.scrollHeight + (trailingLine ? LINE_HEIGHT : 0)
  editor.style.height = height
  editor.style.overflowY = overflowY
  return Math.max(INPUT_MIN_H, Math.min(INPUT_AUTO_MAX_H, measured))
}

/** 手动高度是用户选择的下限，草稿临时撑高的部分不写入偏好。 */
export function useChatInputResize(draft: Ref<string>) {
  const inputShell = shallowRef<HTMLElement | null>(null)
  const preferredHeight = ref(readStoredInputHeight())
  const autoHeight = ref(INPUT_MIN_H)
  const inputShellHeight = computed(() => Math.max(preferredHeight.value, autoHeight.value))
  const multiline = computed(() => inputShellHeight.value >= INPUT_MIN_H + LINE_HEIGHT)
  let inputResizeMove: ((e: PointerEvent) => void) | null = null
  let inputResizeUp: (() => void) | null = null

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
    preferredHeight.value = Math.max(INPUT_MIN_H, Math.min(INPUT_MAX_H, Math.round(height)))
  }

  function saveHeight(): void {
    try {
      localStorage.setItem(INPUT_HEIGHT_KEY, String(preferredHeight.value))
    } catch {
      /* 忽略写入失败，仅本次会话生效 */
    }
  }

  function resizeByKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        isImeCompositionKey(event, false) || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    setHeight(event.key === 'ArrowUp' ? inputShellHeight.value + 12 : preferredHeight.value - 12)
    saveHeight()
  }

  function stopInputResize(): void {
    if (inputResizeMove) window.removeEventListener('pointermove', inputResizeMove)
    if (inputResizeUp) window.removeEventListener('pointerup', inputResizeUp)
    inputResizeMove = null
    inputResizeUp = null
  }

  function startInputResize(e: PointerEvent): void {
    e.preventDefault()
    stopInputResize()
    const startY = e.clientY
    const startH = inputShellHeight.value
    const startMin = preferredHeight.value
    inputResizeMove = (ev: PointerEvent): void => {
      const next = startH - (ev.clientY - startY)
      setHeight(next > startH ? next : Math.min(startMin, next))
    }
    inputResizeUp = (): void => {
      stopInputResize()
      saveHeight()
    }
    window.addEventListener('pointermove', inputResizeMove)
    window.addEventListener('pointerup', inputResizeUp)
  }

  const inputResizer = computed(() => ({
    role: 'separator',
    tabindex: 0,
    title: tr('拖动调整输入框高度'),
    'aria-label': tr('调整输入框高度，上下方向键可调节'),
    'aria-orientation': 'horizontal' as const,
    'aria-valuemin': INPUT_MIN_H,
    'aria-valuemax': INPUT_MAX_H,
    'aria-valuenow': inputShellHeight.value,
    onPointerdown: startInputResize,
    onKeydown: resizeByKey
  }))
  onScopeDispose(stopInputResize)
  return { inputShellHeight, inputResizer, inputShell, multiline, focusEditor }
}
