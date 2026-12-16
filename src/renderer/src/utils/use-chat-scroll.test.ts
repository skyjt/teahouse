import { createPinia, setActivePinia } from 'pinia'
import { effectScope, markRaw, nextTick, watch } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { MessageView } from '../../../shared/ipc'
import { useChatStore } from '../stores/chat'
import { useChatScroll } from './use-chat-scroll'

// 用真实 watcher 模拟消息区切页。首次定位由 store 触发，不挂载整个聊天窗口。
vi.mock('vue', async importVue => ({
  ...await importVue<typeof import('vue')>(),
  onMounted: () => {},
  onBeforeUnmount: () => {}
}))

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
  vi.stubGlobal('document', { getElementById: () => row })
  const pane = scope.run(() => {
    const pane = useChatScroll(chat)
    pane.scrollArea.value = viewport as unknown as HTMLElement
    watch(pane.showLatest, visible => { viewport.parentElement.clientHeight = visible ? 444 : 488 })
    return pane
  })!
  return { chat, viewport, pane, row, id }
}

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
