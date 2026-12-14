import { effectScope } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { chatEnterAction, chatEnterHint } from './chat-enter'
import { useChatInputResize } from './chat-input-resize'

const enter = { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false }
const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
  vi.unstubAllGlobals()
})

it.each([false, true])('两种发送偏好均保留 Shift+Enter，Ctrl/⌘ 按偏好发送或换行，Mac %s', mac => {
  const modified = { ...enter, metaKey: mac, ctrlKey: !mac }
  expect(chatEnterHint(undefined, mac)).toBe('Enter 发送，Shift+Enter 换行')
  expect(chatEnterHint('ctrlEnter', mac)).toBe(mac ? '⌘+Enter 发送，Enter 换行' : 'Ctrl+Enter 发送，Enter 换行')
  expect(chatEnterAction(enter, undefined)).toBe('send')
  expect(chatEnterAction(enter, 'ctrlEnter')).toBe('native')
  expect(chatEnterAction(modified, 'enter')).toBe('newline')
  expect(chatEnterAction(modified, 'ctrlEnter')).toBe('send')
  for (const mode of ['enter', 'ctrlEnter'] as const) {
    expect(chatEnterAction({ ...enter, shiftKey: true }, mode)).toBe('native')
    expect(chatEnterAction({ ...modified, shiftKey: true }, mode)).toBe('newline')
    expect(chatEnterAction({ ...enter, shiftKey: true }, mode, true)).toBe('newline')
  }
})

function editor() {
  const scope = effectScope()
  scopes.push(scope)
  const { inputResizer, inputShellHeight } = scope.run(useChatInputResize)!
  function press(key: string, extra: Partial<KeyboardEvent> = {}) {
    const event = new Event('keydown', { cancelable: true })
    inputResizer.value.onKeydown(Object.assign(event, { key }, extra) as KeyboardEvent)
    return event.defaultPrevented
  }
  return { inputResizer, inputShellHeight, press, scope }
}

it('高度调节支持上下键并与拖动共用上下限和记忆值，只处理未修饰的上下键', () => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key), setItem: (key: string, v: string) => values.set(key, v) })
  const target = new EventTarget()
  vi.stubGlobal('window', target)
  const h = editor()
  expect(h.inputResizer.value).toMatchObject({ role: 'separator', tabindex: 0, 'aria-valuenow': 72 })
  expect(h.press('Enter')).toBe(false)
  expect(h.press('ArrowUp', { isComposing: true })).toBe(false)
  expect(h.press('ArrowUp', { ctrlKey: true })).toBe(false)
  expect(h.press('ArrowUp')).toBe(true)
  expect(h.inputShellHeight.value).toBe(84)
  for (let i = 0; i < 8; i++) h.press('ArrowDown')
  expect(h.inputShellHeight.value).toBe(48)
  h.inputResizer.value.onPointerdown({ clientY: 600, preventDefault() {} } as PointerEvent)
  const drag = () => target.dispatchEvent(Object.assign(new Event('pointermove'), { clientY: 100 }))
  drag()
  target.dispatchEvent(new Event('pointerup'))
  expect(h.inputResizer.value['aria-valuenow']).toBe(320)
  expect(editor().inputShellHeight.value).toBe(320)
  h.press('ArrowDown')
  drag()
  expect(h.inputShellHeight.value).toBe(308)
})
