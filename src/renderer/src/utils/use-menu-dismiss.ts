import { watch, type Ref } from 'vue'

/** 仅在菜单展开时监听。即使相邻控件拦截了点击，按下鼠标或触屏也能收起菜单。 */
export function useMenuDismiss(root: Ref<HTMLElement | null>, open: Ref<boolean>): void {
  function dismiss(): void { open.value = false }
  function outside(event: Event): void {
    if (event.target instanceof Node && !root.value?.contains(event.target)) dismiss()
  }
  watch(open, (visible, _, cleanup) => {
    if (!visible) return
    const capture = { capture: true }
    document.addEventListener('pointerdown', outside, capture)
    document.addEventListener('focusin', outside)
    window.addEventListener('blur', dismiss)
    cleanup(() => {
      document.removeEventListener('pointerdown', outside, capture)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('blur', dismiss)
    })
  })
}
