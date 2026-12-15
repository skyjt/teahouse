import { effectScope, nextTick, ref } from 'vue'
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

function editor(initial = '') {
  const scope = effectScope()
  scopes.push(scope)
  const draft = ref(initial)
  const { inputResizer, inputShellHeight, inputShell } = scope.run(() => useChatInputResize(draft))!
  function press(key: string, extra: Partial<KeyboardEvent> = {}) {
    const event = new Event('keydown', { cancelable: true })
    inputResizer.value.onKeydown(Object.assign(event, { key }, extra) as KeyboardEvent)
    return event.defaultPrevented
  }
  return { inputResizer, inputShellHeight, inputShell, draft, press, scope }
}

it('高度调节支持上下键并与拖动共用上下限和记忆值，只处理未修饰的上下键', () => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key), setItem: (key: string, v: string) => values.set(key, v) })
  const target = new EventTarget()
  vi.stubGlobal('window', target)
  const h = editor()
  expect(h.inputResizer.value).toMatchObject({ role: 'separator', tabindex: 0, 'aria-valuenow': 44 })
  expect(h.press('Enter')).toBe(false)
  expect(h.press('ArrowUp', { isComposing: true })).toBe(false)
  expect(h.press('ArrowUp', { ctrlKey: true })).toBe(false)
  expect(h.press('ArrowUp')).toBe(true)
  expect(h.inputShellHeight.value).toBe(56)
  for (let i = 0; i < 8; i++) h.press('ArrowDown')
  expect(h.inputShellHeight.value).toBe(44)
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

async function mountEditor(initial = '', height = 44, win7 = false) {
  const frames = new Map<number, () => void>()
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { frames.set(++id, run); return id })
  vi.stubGlobal('cancelAnimationFrame', (frame: number) => frames.delete(frame))
  const disconnect = vi.fn()
  let resize!: (width: number) => void
  vi.stubGlobal('ResizeObserver', class {
    constructor(notify: ResizeObserverCallback) {
      resize = width => notify([{ contentRect: { width } } as ResizeObserverEntry], this as ResizeObserver)
    }
    observe() {}
    unobserve() {}
    disconnect = disconnect
  })
  const style = { height: '100%', overflowY: 'auto' }
  const measure = vi.fn(() => height)
  const field = {
    style, tagName: win7 ? 'DIV' : 'TEXTAREA', lastChild: { nodeValue: initial },
    get scrollHeight() { return measure() }
  }
  const shell = Object.assign(new EventTarget(), {
    querySelector: (selector: string) => selector.includes(win7 ? '.win7-chat-editor' : '.input') ? field : null
  })
  const h = editor(initial)
  h.inputShell.value = shell as unknown as HTMLElement
  await nextTick()
  async function paint() {
    await nextTick()
    const pending = [...frames.values()]
    frames.clear()
    pending.forEach(run => run())
    return h.inputShellHeight.value
  }
  return { ...h, shell, resize, disconnect, measure, paint, style }
}

it('草稿切换、换行和粘贴按实际排版增高，最多六行，清空不读残留内容', async () => {
  const h = await mountEditor('换行\n继续', 68)
  expect(await h.paint()).toBe(68)
  expect(h.style).toEqual({ height: '100%', overflowY: 'auto' })
  h.measure.mockReturnValue(1200)
  h.draft.value = '长段落'.repeat(600)
  h.shell.dispatchEvent(new Event('input'))
  h.shell.dispatchEvent(new Event('input'))
  expect(await h.paint()).toBe(164)
  expect(h.measure).toHaveBeenCalledTimes(2)
  h.measure.mockReturnValue(92)
  h.draft.value = '别的会话\n有三行\n草稿'
  expect(await h.paint()).toBe(92)
  h.shell.dispatchEvent(new Event('input'))
  h.draft.value = ''
  expect(await h.paint()).toBe(44)
  expect(h.measure).toHaveBeenCalledTimes(3)
})

it('宽度变化重测折行，高度变化不循环测量，编辑器卸载移除监听并取消待处理帧', async () => {
  const h = await mountEditor('会自动折行的文字', 92)
  h.resize(240)
  expect(await h.paint()).toBe(92)
  h.resize(240)
  await h.paint()
  expect(h.measure).toHaveBeenCalledTimes(1)
  h.measure.mockReturnValue(44)
  h.resize(600)
  expect(await h.paint()).toBe(44)
  h.resize(200)
  h.scope.stop()
  expect(h.disconnect).toHaveBeenCalledOnce()
  h.shell.dispatchEvent(new Event('compositionstart'))
  h.shell.dispatchEvent(new Event('input'))
  h.draft.value = '已卸载'
  await h.paint()
  expect(h.measure).toHaveBeenCalledTimes(2)
})

it.each([false, true])('合成期间草稿尚为空也能增高，取消组词和清空回到用户下限，Win7 %s', async win7 => {
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', { getItem: () => '72', setItem })
  const h = await mountEditor('', 116, win7)
  h.shell.dispatchEvent(new Event('compositionstart'))
  h.shell.dispatchEvent(new Event('input'))
  expect(await h.paint()).toBe(116)
  h.shell.dispatchEvent(new Event('compositionend'))
  expect(await h.paint()).toBe(72)
  h.draft.value = '多行'
  expect(await h.paint()).toBe(116)
  expect(setItem).not.toHaveBeenCalled()
  h.press('ArrowUp')
  expect(setItem).toHaveBeenCalledWith('chat-input-height', '128')
  h.draft.value = ''
  expect(await h.paint()).toBe(128)
})

it.each([false, true])('末尾换行的空行只计一次，Win7 %s', async win7 => {
  const h = await mountEditor('一行\n', win7 ? 44 : 68, win7)
  expect(await h.paint()).toBe(68)
})

it('长草稿上按下分隔条或轻微下拖，不会把自动撑开的高度记为偏好', async () => {
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', { getItem: () => '56', setItem })
  const target = new EventTarget()
  vi.stubGlobal('window', target)
  const h = await mountEditor('长草稿', 440)
  expect(await h.paint()).toBe(164)
  h.inputResizer.value.onPointerdown({ clientY: 500, preventDefault() {} } as PointerEvent)
  target.dispatchEvent(Object.assign(new Event('pointermove'), { clientY: 506 }))
  target.dispatchEvent(new Event('pointerup'))
  expect(setItem).toHaveBeenCalledWith('chat-input-height', '56')
  h.draft.value = ''
  expect(await h.paint()).toBe(56)
})
