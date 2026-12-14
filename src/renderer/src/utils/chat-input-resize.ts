import { computed, onScopeDispose, ref } from 'vue'
import { isImeCompositionKey } from './ime'
import { tr } from './i18n'

const INPUT_MIN_H = 48
const INPUT_MAX_H = 320
const INPUT_DEFAULT_H = 72

function readStoredInputHeight(): number {
  try {
    const v = Number(localStorage.getItem('chat-input-height'))
    if (Number.isFinite(v) && v >= INPUT_MIN_H && v <= INPUT_MAX_H) return v
  } catch {
    /* localStorage 不可用时退默认值 */
  }
  return INPUT_DEFAULT_H
}

/** 鼠标拖动与键盘共用输入框高度范围和本机偏好。 */
export function useChatInputResize() {
  const inputShellHeight = ref(readStoredInputHeight())
  let inputResizeMove: ((e: PointerEvent) => void) | null = null
  let inputResizeUp: (() => void) | null = null

  function setHeight(height: number): void {
    inputShellHeight.value = Math.max(INPUT_MIN_H, Math.min(INPUT_MAX_H, Math.round(height)))
  }

  function saveHeight(): void {
    try {
      localStorage.setItem('chat-input-height', String(inputShellHeight.value))
    } catch {
      /* 忽略写入失败，仅本次会话生效 */
    }
  }

  function resizeByKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        isImeCompositionKey(event, false) || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    setHeight(inputShellHeight.value + (event.key === 'ArrowUp' ? 12 : -12))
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
    inputResizeMove = (ev: PointerEvent): void => {
      setHeight(startH - (ev.clientY - startY))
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
  return { inputShellHeight, inputResizer }
}
