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

async function mountEditor(initial = '', height = 36, win7 = false) {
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
  const scope = effectScope()
  scopes.push(scope)
  const draft = ref(initial)
  const fontSize = ref(15)
  const h = scope.run(() => useChatInputResize(draft, fontSize))!
  h.inputShell.value = shell as unknown as HTMLElement
  await nextTick()
  async function paint() {
    await nextTick()
    const pending = [...frames.values()]
    frames.clear()
    pending.forEach(run => run())
    return h.inputShellHeight.value
  }
  return { ...h, draft, fontSize, scope, shell, resize, disconnect, measure, paint, style }
}

it.each([false, true])('字号改变时重测已有草稿，单行仍高 36px，Win7 %s', async win7 => {
  const h = await mountEditor('接近行尾的草稿', 36, win7)
  expect(await h.paint()).toBe(36)
  // 15 和 16 的行高相同，字号变化依然可能多折一行。
  h.measure.mockReturnValue(60)
  h.fontSize.value = 16
  expect(await h.paint()).toBe(60)
  h.measure.mockReturnValue(800)
  h.fontSize.value = 20
  expect(await h.paint()).toBe(36 + 5 * 30)
  h.measure.mockReturnValue(36)
  h.fontSize.value = 13
  expect(await h.paint()).toBe(36)
  expect(h.lineHeight.value).toBe(20)
})

it('草稿切换、换行和粘贴按实际排版增高，最多六行，清空不读残留内容', async () => {
  const h = await mountEditor('换行\n继续', 60)
  expect(await h.paint()).toBe(60)
  expect(h.multiline.value).toBe(true)
  expect(h.style).toEqual({ height: '100%', overflowY: 'auto' })
  h.measure.mockReturnValue(1200)
  h.draft.value = '长段落'.repeat(600)
  h.shell.dispatchEvent(new Event('input'))
  h.shell.dispatchEvent(new Event('input'))
  expect(await h.paint()).toBe(156)
  expect(h.measure).toHaveBeenCalledTimes(2)
  h.measure.mockReturnValue(84)
  h.draft.value = '别的会话\n有三行\n草稿'
  expect(await h.paint()).toBe(84)
  h.shell.dispatchEvent(new Event('input'))
  h.draft.value = ''
  expect(await h.paint()).toBe(36)
  expect(h.multiline.value).toBe(false)
  expect(h.measure).toHaveBeenCalledTimes(3)
})

it('宽度变化重测折行，高度变化不循环测量，编辑器卸载移除监听并取消待处理帧', async () => {
  const h = await mountEditor('会自动折行的文字', 84)
  h.resize(240)
  expect(await h.paint()).toBe(84)
  h.resize(240)
  await h.paint()
  expect(h.measure).toHaveBeenCalledTimes(1)
  h.measure.mockReturnValue(36)
  h.resize(600)
  expect(await h.paint()).toBe(36)
  h.resize(200)
  h.scope.stop()
  expect(h.disconnect).toHaveBeenCalledOnce()
  h.shell.dispatchEvent(new Event('compositionstart'))
  h.shell.dispatchEvent(new Event('input'))
  h.draft.value = '已卸载'
  await h.paint()
  expect(h.measure).toHaveBeenCalledTimes(2)
})

it.each([false, true])('忽略旧版手动高度，长草稿缩短或清空后恢复单行，Win7 %s', async win7 => {
  const getItem = vi.fn((key: string) => key === 'chat-input-height-v2' ? '240' : '112')
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', { getItem, setItem })
  const h = await mountEditor('', 36, win7)
  expect(await h.paint()).toBe(36)
  h.draft.value = '长草稿'.repeat(100)
  h.measure.mockReturnValue(440)
  expect(await h.paint()).toBe(156)
  h.draft.value = '一行'
  h.measure.mockReturnValue(36)
  expect(await h.paint()).toBe(36)
  h.draft.value = ''
  expect(await h.paint()).toBe(36)
  expect(getItem).not.toHaveBeenCalled()
  expect(setItem).not.toHaveBeenCalled()
})

it.each([false, true])('合成期间草稿尚为空也能增高，取消组词和清空回到单行，Win7 %s', async win7 => {
  const h = await mountEditor('', 108, win7)
  h.shell.dispatchEvent(new Event('compositionstart'))
  h.shell.dispatchEvent(new Event('input'))
  expect(await h.paint()).toBe(108)
  h.shell.dispatchEvent(new Event('compositionend'))
  expect(await h.paint()).toBe(36)
  h.draft.value = '多行'
  expect(await h.paint()).toBe(108)
  h.draft.value = ''
  expect(await h.paint()).toBe(36)
})

it.each([false, true])('末尾换行的空行只计一次，Win7 %s', async win7 => {
  const h = await mountEditor('一行\n', win7 ? 36 : 60, win7)
  expect(await h.paint()).toBe(60)
})

it.each([false, true])('缩放取整误差不撑高单行，也不漏掉换行，Win7 %s', async win7 => {
  const h = await mountEditor('文字', 37, win7)
  expect(await h.paint()).toBe(36)
  for (const measured of [59, 61]) {
    h.measure.mockReturnValue(measured)
    h.shell.dispatchEvent(new Event('input'))
    expect(await h.paint()).toBe(60)
    expect(h.multiline.value).toBe(true)
  }
  h.measure.mockReturnValue(36)
  h.shell.dispatchEvent(new Event('input'))
  expect(await h.paint()).toBe(36)
  expect(h.multiline.value).toBe(false)
})
