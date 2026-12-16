import { createPinia, setActivePinia } from 'pinia'
import { effectScope, markRaw, nextTick, watch } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { MessageView } from '../../../shared/ipc'
import { useChatStore } from '../stores/chat'
import { useChatScroll } from './use-chat-scroll'
import { flushWindowResume } from './window-attention'

// 用真实 watcher 模拟消息区切页。首次定位由 store 触发，不挂载整个聊天窗口。
vi.mock('vue', async importVue => ({
  ...await importVue<typeof import('vue')>(),
  onMounted: (callback: () => void) => { mount = callback },
  onBeforeUnmount: (callback: () => void) => { unmount = callback }
}))

let mount: () => void
let unmount: () => void
let scope: ReturnType<typeof effectScope>
beforeEach(() => {
  setActivePinia(createPinia())
  scope = effectScope()
})
afterEach(() => {
  scope.stop()
  vi.unstubAllGlobals()
})

function setup() {
  const chat = useChatStore()
  const id = 'group:test'
  chat.activeConvId = id
  const message = (seq: number): MessageView => ({
    convId: id, id: String(seq), seq, senderId: 'peer', isMine: false,
    kind: 'text', text: String(seq), status: 'sent', ts: 1000
  })
  chat.setConversationMessages(id, Array.from({ length: 50 }, (_, i) => message(i + 1)))
  const row = { offsetHeight: 40, getBoundingClientRect: () => ({ top: 84 + 1250 - viewport.scrollTop }) }
  const viewport = markRaw({
    clientHeight: 542, parentElement: { clientHeight: 488 }, scrollHeight: 2554, scrollTop: 2012,
    getBoundingClientRect: () => ({ top: 84 }),
    contains: (node: unknown) => node === row
  })
  vi.stubGlobal('window', { requestAnimationFrame: (callback: () => void) => callback() })
  const page = Object.assign(new EventTarget(), { hidden: false, getElementById: () => row })
  const hide = (hidden: boolean) => {
    page.hidden = hidden
    page.dispatchEvent(new Event('visibilitychange'))
  }
  vi.stubGlobal('document', page)
  const pane = scope.run(() => {
    const pane = useChatScroll(chat)
    pane.scrollArea.value = viewport as unknown as HTMLElement
    watch(pane.showLatest, visible => { viewport.parentElement.clientHeight = visible ? 444 : 488 })
    return pane
  })!
  return { chat, viewport, pane, row, id, hide, message }
}

it('托盘隐藏时只裁剪缓存，恢复定位后才报告新末行，解绑后不再暂停', async () => {
  const { chat, pane, id, hide, message } = setup()
  mount()
  chat.requestConversationScroll('latest')
  await nextTick()
  await nextTick()
  expect(pane.visibleTail.value?.seq).toBe(50)
  hide(true)
  chat.setConversationMessages(id, Array.from({ length: 401 }, (_, i) => message(i + 1)))
  await nextTick()
  expect(chat.activeMessages).toHaveLength(300)
  expect(pane.displayedMessages.value).toHaveLength(50)
  expect(pane.visibleTail.value?.seq).toBe(50)
  hide(false)
  await nextTick()
  await nextTick()
  expect(pane.displayedMessages.value).toBe(chat.activeMessages)
  expect(pane.visibleTail.value?.seq).toBe(401)
  unmount()
  hide(true)
  expect(pane.displayedMessages.value).toBe(chat.activeMessages)
})

it('关窗前上翻且 scroll 还没触发，恢复时输入栏缩小也不跟随新消息或报告新末行', async () => {
  const { chat, viewport, pane, id, message, hide } = setup()
  mount()
  chat.requestConversationScroll('latest')
  await nextTick()
  await nextTick()
  viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight - 60
  const position = viewport.scrollTop
  hide(true)
  chat.appendConversationMessage(id, message(51))
  await nextTick()
  viewport.clientHeight += 60
  hide(false)
  await nextTick()
  await nextTick()
  expect(pane.displayedMessages.value.at(-1)?.seq).toBe(51)
  expect(viewport.scrollTop).toBe(position)
  expect(pane.visibleTail.value?.seq).not.toBe(51)
  unmount()
})

it('快速显示再隐藏时取消待刷新的消息，下一次随会话推送一起补齐，旧帧回调无副作用', async () => {
  const { chat, pane, id, message, hide } = setup()
  mount()
  chat.requestConversationScroll('latest')
  await nextTick()
  await nextTick()
  const frames: Array<() => void> = []
  vi.stubGlobal('window', { requestAnimationFrame: (callback: () => void) => frames.push(callback) })
  hide(true)
  chat.appendConversationMessage(id, message(51))
  hide(false)
  expect(pane.displayedMessages.value).toHaveLength(50)
  hide(true)
  frames.shift()!()
  expect(pane.displayedMessages.value).toHaveLength(50)
  chat.appendConversationMessage(id, message(52))
  await nextTick()
  hide(false)
  flushWindowResume()
  await nextTick()
  await nextTick()
  expect(pane.visibleTail.value?.seq).toBe(52)
  hide(true)
  chat.appendConversationMessage(id, message(53))
  for (const callback of frames) callback()
  expect(pane.displayedMessages.value).toHaveLength(52)
  unmount()
})

it('隐藏时定位历史页不复用暂停的旧页，不裁剪正在阅读的记录', async () => {
  const { chat, pane, id, hide, message } = setup()
  mount()
  hide(true)
  chat.scrollTarget = { id: '26', historyId: '26' }
  chat.requestConversationScroll('target')
  chat.setConversationMessages(id, Array.from({ length: 450 }, (_, i) => message(i + 1)))
  await nextTick()
  await nextTick()
  expect(pane.displayedMessages.value).toHaveLength(450)
  expect(pane.visibleTail.value).toBeNull()
  unmount()
})

it('最新一页中段的搜索结果按导航条实际占位居中', async () => {
  const { chat, viewport, row } = setup()
  chat.scrollTarget = { id: '26', historyId: '26' }
  chat.requestConversationScroll('target')
  await nextTick()
  await nextTick()
  await nextTick()
  expect(viewport.parentElement.clientHeight).toBe(444)
  expect(row.getBoundingClientRect().top - 84 + row.offsetHeight / 2).toBe(222)
})

it('从引用返回时保留来源行的偏移，抵达最新记录前不报告可见末行', async () => {
  const { chat, viewport, pane, row, id } = setup()
  chat.scrollTarget = { id: '26', offset: 53 }
  chat.requestConversationScroll('target')
  await nextTick()
  await nextTick()
  await nextTick()
  expect(row.getBoundingClientRect().top - 84).toBe(53)
  expect(pane.visibleTail.value).toBeNull()
  viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight
  await pane.onScroll()
  expect(pane.visibleTail.value).toEqual({ convId: id, seq: 50 })
  viewport.scrollTop -= 140
  await pane.onScroll()
  expect(pane.visibleTail.value).toBeNull()
})
