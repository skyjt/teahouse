import { effectScope, nextTick, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { chatScrollState, readingPosition, useChatViewport } from './chat-viewport'

it('距底 24px 内继续跟随，一屏起显示回到最新，125% 缩放保留小数边界', () => {
  const h = view()
  h.el.scrollTop = 476
  expect(chatScrollState(h.el)).toBe('bottom')
  h.el.scrollTop = 475.2
  expect(chatScrollState(h.el)).toBe('near')
  h.el.scrollTop = 0
  expect(chatScrollState(h.el)).toBe('far')
})

it('悬浮输入栏下的滚动空间计入末尾留白，不计入一屏的阅读高度', () => {
  const h = view()
  Object.defineProperty(h.el, 'parentElement', { value: { clientHeight: 400 } })
  h.el.scrollTop = 100
  expect(chatScrollState(h.el)).toBe('far')
  h.el.scrollTop = 101
  expect(chatScrollState(h.el)).toBe('near')
  h.el.scrollTop = 475
  expect(chatScrollState(h.el)).toBe('near')
  h.el.scrollTop = 476
  expect(chatScrollState(h.el)).toBe('bottom')
})

it('翻页时锚定消息行，避开可能被合并的时间分隔线', () => {
  const row = (top: number, sep = false) => ({
    classList: { contains: (name: string) => name === 'sep' && sep },
    getBoundingClientRect: () => ({ top, bottom: top + 40 })
  })
  const rows = [row(30), row(70, true), row(110)]
  const position = readingPosition(view().el, { children: rows } as unknown as HTMLElement)
  expect(position?.row).toBe(rows[2])
  expect(position?.offset).toBe(26)
})

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
  vi.unstubAllGlobals()
})

function view(onResize?: (el: HTMLElement) => void) {
  const scope = effectScope()
  scopes.push(scope)
  let resize!: () => void
  const observe = vi.fn(), disconnect = vi.fn()
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: (entries: ResizeObserverEntry[]) => void) { resize = () => callback([]) }
    observe = observe
    disconnect = disconnect
  })
  let height = 50, imageHeight = 0, following = true, scroll = 500
  const el = new EventTarget() as HTMLElement
  Object.defineProperties(el, {
    clientHeight: { value: 500, writable: true },
    scrollHeight: { get: () => 20 * height + imageHeight },
    scrollTop: { get: () => scroll, set: (v: number) => { scroll = Math.min(el.scrollHeight - el.clientHeight, v) } },
    getBoundingClientRect: { value: () => ({ top: 84 }) }
  })
  const rows = Array.from({ length: 20 }, (_, i) => ({
    getBoundingClientRect: () => ({
      top: 84 + height * i + (i ? imageHeight : 0) - scroll,
      bottom: 84 + height * (i + 1) + imageHeight - scroll
    })
  }))
  const content = { children: rows, contains: (row: typeof rows[number]) => rows.includes(row) } as unknown as HTMLElement
  const viewport = shallowRef<HTMLElement | null>(el)
  scope.run(() => useChatViewport(viewport, shallowRef(content), () => following, onResize))
  // 两种会话都在 scroll 事件中按距底 24px 更新跟随意图。
  el.addEventListener('scroll', () => {
    following = el.scrollHeight - el.clientHeight - el.scrollTop <= 24
  })
  return {
    el, viewport, resize, observe, disconnect,
    setViewport: (value: number) => { Object.assign(el, { clientHeight: value }); resize() },
    setDensity: (size: number) => { height = size; resize() },
    loadFirstImage: () => { imageHeight = 90; resize() },
    scrollUp: (value: number) => { el.scrollTop = value; el.dispatchEvent(new Event('scroll')) },
    enterHistory: () => { following = false }
  }
}

it('重复测得相同的遮挡高度不重写样式，输入栏收起后同步新高度', () => {
  const scope = effectScope()
  scopes.push(scope)
  let resize!: () => void
  let bottom = 556
  const pane = { getBoundingClientRect: () => ({ bottom: 640 }) }
  const body = { parentElement: pane, getBoundingClientRect: () => ({ bottom }) }
  const values = new Map<string, string>()
  const setProperty = vi.fn((name: string, value: string) => values.set(name, value))
  const el = Object.assign(new EventTarget(), {
    parentElement: body, clientHeight: 400, scrollHeight: 400, scrollTop: 0,
    style: { getPropertyValue: (name: string) => values.get(name), setProperty }
  }) as unknown as HTMLElement
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) {
      resize = () => callback([{ target: body } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
    }
    observe = vi.fn()
    disconnect = vi.fn()
  })
  scope.run(() => useChatViewport(shallowRef(el), shallowRef(el), () => true))
  resize()
  expect(setProperty).toHaveBeenCalledOnce()
  expect(values.get('--chat-overlap')).toBe('84px')
  bottom = 586
  resize()
  resize()
  expect(setProperty).toHaveBeenCalledTimes(2)
  expect(values.get('--chat-overlap')).toBe('54px')
})

it('窗体缩小或输入框加高后仍显示末条，密度变化也继续贴底，离开后释放监听', async () => {
  const h = view()
  expect(h.observe).toHaveBeenCalledTimes(2)
  h.setViewport(390)
  expect(h.el.scrollTop).toBe(610)
  h.setViewport(378)
  expect(h.el.scrollTop).toBe(622)
  h.setDensity(52)
  expect(h.el.scrollTop).toBe(662)
  h.viewport.value = null
  await nextTick()
  expect(h.disconnect).toHaveBeenCalledTimes(1)
})

it('连续换行时，前一帧贴底的 scroll 事件晚于新高度生效、早于下一次 ResizeObserver', () => {
  const h = view()
  h.setViewport(464)
  for (const height of [428, 392, 356]) {
    Object.assign(h.el, { clientHeight: height })
    h.el.dispatchEvent(new Event('scroll'))
    h.resize()
    expect(h.el.scrollTop).toBe(h.el.scrollHeight - height)
  }
  h.setDensity(60)
  expect(h.el.scrollTop).toBe(844)
})

it('浏览器已自动向下移动一小段，仍须跟上换行后的新底部', () => {
  const h = view()
  h.setViewport(456)
  Object.assign(h.el, { clientHeight: 412 })
  h.el.scrollTop += 12
  h.el.dispatchEvent(new Event('scroll'))
  h.resize()
  expect(h.el.scrollTop).toBe(588)
})

it('移除后立即粘贴多张图片，上一帧回调不能将输入栏占用的高度误判为上翻', () => {
  let flush!: FrameRequestCallback
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { flush = fn; return 1 })
  const h = view(el => { if (chatScrollState(el) !== 'bottom') h.enterHistory() })
  h.resize()
  Object.assign(h.el, { clientHeight: 380 })
  flush(16)
  h.setViewport(300)
  expect(h.el.scrollTop).toBe(700)
  h.scrollUp(400)
  flush(32)
  expect(h.el.scrollTop).toBe(400)
})

it('切换到 125% 缩放时，亚像素舍入不算用户上翻', () => {
  const h = view()
  h.setViewport(437)
  expect(h.el.scrollTop).toBe(563)
  Object.assign(h.el, { clientHeight: 250, scrollTop: 562.4 })
  h.el.dispatchEvent(new Event('scroll'))
  h.resize()
  expect(h.el.scrollTop).toBe(750)
})

it('前一次贴底后主动上翻或进入历史，输入框增高不抢回尾部', () => {
  const h = view()
  h.setViewport(464)
  h.scrollUp(480)
  h.setViewport(400)
  expect(h.el.scrollTop).toBe(480)
  h.loadFirstImage()
  expect(h.el.scrollTop).toBe(570)

  const history = view()
  history.setViewport(464)
  history.enterHistory()
  Object.assign(history.el, { clientHeight: 400 })
  history.el.dispatchEvent(new Event('scroll'))
  history.resize()
  expect(history.el.scrollTop).toBe(536)
})

it('上翻后保留第一条可见消息的相对位置，不覆盖已完成的跳转或浏览器锚定', () => {
  const h = view()
  h.scrollUp(263)
  h.setViewport(370)
  expect(h.el.scrollTop).toBe(263)
  h.setDensity(60)
  expect(h.el.scrollTop).toBe(313)
  h.el.scrollTop = 441
  h.setDensity(47)
  expect(h.el.scrollTop).toBe(441)
})

it('消息行随视口同步定位，导航显隐延至下一帧合并，切换会话时取消旧回调', async () => {
  let flush!: FrameRequestCallback
  const schedule = vi.fn((fn: FrameRequestCallback) => { flush = fn; return 7 })
  const cancel = vi.fn()
  vi.stubGlobal('requestAnimationFrame', schedule)
  vi.stubGlobal('cancelAnimationFrame', cancel)
  const measure = vi.fn()
  const h = view(measure)
  h.scrollUp(120)
  h.setViewport(390)
  h.loadFirstImage()
  expect(h.el.scrollTop).toBe(210)
  expect(schedule).toHaveBeenCalledTimes(1)
  expect(measure).not.toHaveBeenCalled()
  flush(16)
  expect(measure).toHaveBeenCalledWith(h.el)
  h.resize()
  h.viewport.value = null
  await nextTick()
  expect(cancel).toHaveBeenCalledWith(7)
})
