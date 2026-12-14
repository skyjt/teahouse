import { nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { isPlainEscape } from './escape'

// 过滤收起的管理设置和提交时禁用的控件，按当前可见项计算边界。
export function containTab(event: KeyboardEvent): void {
  const panel = event.currentTarget as HTMLElement
  const controls = Array.from(panel.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), summary, [tabindex="0"]'
  )).filter(el => el.getClientRects().length && !el.closest('details:not([open]) > :not(summary)'))
  const first = controls[0]
  const last = controls[controls.length - 1]
  if (!first) {
    event.preventDefault()
    panel.focus()
  } else if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first?.focus()
  }
}

/** Teleport 到主窗的选人面板共用焦点与退出逻辑，原生 dialog 由 showModal 接管。 */
export function useRecipientDialog(focusSearch: () => void, requestClose: () => void, busy: Ref<boolean>) {
  const dialogRef = ref<HTMLElement | null>(null)
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  // 按钮被禁用前接住焦点，避免下一次 Tab 进入底层聊天窗口。
  watch(busy, locked => {
    if (locked) dialogRef.value?.focus()
    else void nextTick(focusSearch)
  })
  function onWindowKeydown(event: KeyboardEvent): void {
    if (event.key === 'Tab' && dialogRef.value && !dialogRef.value.contains(document.activeElement)) {
      event.preventDefault()
      dialogRef.value.focus()
      if (!busy.value) focusSearch()
      return
    }
    if (!isPlainEscape(event)) return
    event.preventDefault()
    requestClose()
  }
  onMounted(() => {
    window.addEventListener('keydown', onWindowKeydown)
    void nextTick(focusSearch)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onWindowKeydown)
    if (previousFocus?.isConnected) previousFocus.focus()
  })
  return dialogRef
}
