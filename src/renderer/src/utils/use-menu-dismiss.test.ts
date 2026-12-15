import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { useMenuDismiss } from './use-menu-dismiss'

afterEach(() => { vi.unstubAllGlobals() })

it('菜单内部移动焦点不关闭，外部按下、聚焦或窗口失焦收起，卸载清除监听', async () => {
  const doc = new EventTarget()
  const win = new EventTarget()
  vi.stubGlobal('Node', EventTarget)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', win)
  const contains = vi.fn(() => true)
  const root = shallowRef({ contains } as unknown as HTMLElement)
  const open = ref(false)
  const scope = effectScope()
  scope.run(() => useMenuDismiss(root, open))
  doc.dispatchEvent(new Event('pointerdown'))
  expect(contains).not.toHaveBeenCalled()
  for (const type of ['pointerdown', 'focusin', 'blur']) {
    open.value = true
    await nextTick()
    contains.mockReturnValue(true)
    doc.dispatchEvent(new Event('focusin'))
    expect(open.value).toBe(true)
    contains.mockReturnValue(false)
    const target = type === 'blur' ? win : doc
    target.dispatchEvent(new Event(type))
    expect(open.value).toBe(false)
    await nextTick()
  }
  open.value = true
  await nextTick()
  scope.stop()
  win.dispatchEvent(new Event('blur'))
  doc.dispatchEvent(new Event('pointerdown'))
  doc.dispatchEvent(new Event('focusin'))
  expect(open.value).toBe(true)
})
