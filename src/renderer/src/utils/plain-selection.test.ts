import { afterEach, expect, it, vi } from 'vitest'
import { copyPlainSelection, messageSelection } from './plain-selection'
import { selectedChatText } from './chat-selection'

afterEach(() => vi.unstubAllGlobals())

function selection(inBubble: boolean, withEmoji = false) {
  const source = "SELECT\u00a0t.id,\t'  😀  ' FROM t;\n"
  const rendered = source.replace('\u00a0', ' ').trimEnd()
  class Surface {
    closest(selector: string) {
      if (selector === '.msgs') return this
      if (selector === '[data-copy-message]' && inBubble) return this
      return null
    }
    contains() { return true }
  }
  class Input {}
  vi.stubGlobal('Element', Surface)
  vi.stubGlobal('HTMLInputElement', Input)
  vi.stubGlobal('HTMLTextAreaElement', Input)
  const surface = new Surface() as unknown as HTMLElement
  const range = {
    commonAncestorContainer: { parentElement: surface },
    toString: () => source, intersectsNode: () => true,
    cloneContents: () => ({ querySelector: () => withEmoji })
  } as unknown as Range
  vi.stubGlobal('window', { getSelection: () => ({ rangeCount: 1, getRangeAt: () => range, toString: () => rendered }) })
  const setData = vi.fn()
  const event = { clipboardData: { setData }, preventDefault: vi.fn() } as unknown as ClipboardEvent
  return { event, setData, range, surface, source, rendered, Input }
}

it('单条内网通消息的划选菜单和快捷键都保留不换行空格、缩进和尾换行', () => {
  const { event, setData, surface, source } = selection(true)
  expect(selectedChatText(surface)).toBe(source)
  copyPlainSelection(event)
  expect(setData).toHaveBeenCalledWith('text/plain', source)
  expect(event.preventDefault).toHaveBeenCalled()
})

it('跨气泡沿用浏览器分段，含表情时仍只写可见纯文本', () => {
  const { event, range } = selection(false)
  expect(messageSelection(range)).toBeUndefined()
  copyPlainSelection(event)
  expect(event.preventDefault).not.toHaveBeenCalled()
  const emoji = selection(false, true)
  copyPlainSelection(emoji.event)
  expect(emoji.setData).toHaveBeenCalledWith('text/plain', emoji.rendered)
})

it('不让页面上残留的选区覆盖输入框复制', () => {
  const { event, Input, setData } = selection(true)
  copyPlainSelection(Object.assign(event, { target: new Input() }))
  expect(setData).not.toHaveBeenCalled()
})
