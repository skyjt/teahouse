import { onUnmounted, ref } from 'vue'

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

/** 可拖拽调节的输入框高度：拖输入区顶部手柄上下改 .input-shell 高度。 */
export function useChatInputResize() {
  const inputShellHeight = ref(readStoredInputHeight())
  let inputResizeMove: ((e: PointerEvent) => void) | null = null
  let inputResizeUp: (() => void) | null = null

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
      const next = startH - (ev.clientY - startY)
      inputShellHeight.value = Math.max(INPUT_MIN_H, Math.min(INPUT_MAX_H, Math.round(next)))
    }
    inputResizeUp = (): void => {
      stopInputResize()
      try {
        localStorage.setItem('chat-input-height', String(inputShellHeight.value))
      } catch {
        /* 忽略写入失败，仅本次会话生效 */
      }
    }
    window.addEventListener('pointermove', inputResizeMove)
    window.addEventListener('pointerup', inputResizeUp)
  }

  onUnmounted(stopInputResize)
  return { inputShellHeight, startInputResize, stopInputResize }
}
