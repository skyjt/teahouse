import { createPinia, setActivePinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import type { AssistantTodo } from '../../../shared/assistant'
import { useAssistantStore } from './assistant'
import { useAssistantTodosStore } from './assistant-todos'
import { useChatStore } from './chat'

const source = { convId: 'group:team', msgId: 'q', seq: 12, ts: 88, text: '请核对清单。', sender: '顾明' }
const item: AssistantTodo = { status: 'pending', source, updatedAt: 90 }
const result = { ok: true, value: [item] }

async function setup() {
  setActivePinia(createPinia())
  const chat = useChatStore()
  const assistant = useAssistantStore()
  const unsubscribe = vi.fn()
  const subscribe = (_fn: (e: object) => void) => unsubscribe
  const api = {
    assistantTodos: vi.fn().mockResolvedValue(result),
    onMsgStatus: vi.fn(subscribe), onMsgNew: vi.fn(subscribe),
    onMsgUpdated: vi.fn(subscribe), onConvsUpdated: vi.fn(subscribe)
  }
  vi.stubGlobal('window', { pantry: api })
  const store = useAssistantTodosStore()
  expect(api.assistantTodos).not.toHaveBeenCalled()
  assistant.apply({ ...assistant.settings, revision: 1, enabled: true })
  await Promise.resolve()
  expect(store.find(source)).toEqual(item)
  return { chat, assistant, store, api, unsubscribe }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('只发定位字段，写入期间不重复操作，失败不改个人状态', async () => {
  const { store, api } = await setup()
  api.assistantTodos.mockResolvedValueOnce({ ok: false, error: 'storage' })
  const first = store.act('done', source)
  const again = store.act('cancelled', source)
  expect(await first).toBe(false)
  expect(await again).toBe(false)
  expect(api.assistantTodos).toHaveBeenCalledTimes(2)
  expect(api.assistantTodos).toHaveBeenLastCalledWith({
    action: 'done', source: { convId: 'group:team', msgId: 'q', seq: 12, ts: 88 }
  })
  expect(store.items[0].status).toBe('pending')
  expect(store.error).toContain('保存失败')
  api.assistantTodos.mockResolvedValueOnce({ ok: false, error: 'stale' })
  expect(await store.act('done', source)).toBe(false)
  expect(store.items).toEqual([])
})

it.each(['停用', '排除', '撤回', '换身份', '删除倒计时'])('%s 后迟到的旧数据不会重新显示', async action => {
  const { store, assistant, chat, api } = await setup()
  let finish!: (answer: typeof result) => void
  api.assistantTodos.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    .mockResolvedValueOnce({ ok: true, value: [] })
  const old = store.load()
  if (action === '停用') assistant.apply({ ...assistant.settings, revision: 2, enabled: false })
  if (action === '排除') assistant.apply({ ...assistant.settings, revision: 2, excluded: [source.convId] })
  if (action === '换身份') chat.selfId = 'another'
  if (action === '撤回') {
    const [onStatus] = api.onMsgStatus.mock.calls[0]
    onStatus({ id: 'q', convId: source.convId, status: 'recalled' })
  }
  if (action === '删除倒计时') chat.pendingRemoval = { convId: source.convId, name: '项目组', secondsLeft: 10 }
  expect(store.items).toEqual([])
  finish(result)
  await old
  expect(store.items).toEqual([])
  expect(store.busy).toBe(false)
  if (action === '排除' || action === '停用' || action === '删除倒计时') {
    expect(await store.act('add', source)).toBe(false)
  }
})

it('仅在清单打开时合并同会话的连续消息，离开时取消刷新', async () => {
  vi.useFakeTimers()
  const { store, api, unsubscribe } = await setup()
  const [send] = api.onMsgNew.mock.calls[0]
  const message = { convId: source.convId, kind: 'text', status: 'sent' }
  send(message)
  store.setVisible(true)
  send({ ...message, convId: 'single:other' })
  send({ ...message, kind: 'file' })
  await vi.advanceTimersByTimeAsync(500)
  expect(api.assistantTodos).toHaveBeenCalledOnce()
  for (let i = 0; i < 20; i++) send(message)
  await vi.advanceTimersByTimeAsync(500)
  expect(api.assistantTodos).toHaveBeenCalledTimes(2)
  send(message)
  store.setVisible(false)
  await vi.advanceTimersByTimeAsync(500)
  expect(api.assistantTodos).toHaveBeenCalledTimes(2)
  store.$dispose()
  expect(unsubscribe).toHaveBeenCalledTimes(4)
})
