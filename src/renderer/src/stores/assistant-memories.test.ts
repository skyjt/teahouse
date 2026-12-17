import { createPinia, setActivePinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import type { AssistantApi, AssistantMemory } from '../../../shared/assistant'
import { useAssistantStore } from './assistant'
import { useAssistantMemoriesStore } from './assistant-memories'

const source = { convId: 'group:team', msgId: 'q', seq: 12, ts: 88, text: '清单用第二版。', sender: '顾明' }
const memory: AssistantMemory = { source, createdAt: 90 }
const other: AssistantMemory = {
  source: { ...source, convId: 'single:lin', msgId: 'r', text: '周五联调。', sender: '小林' }, createdAt: 89
}

async function setup() {
  setActivePinia(createPinia())
  const assistant = useAssistantStore()
  const subscribe = (_fn: (e: object) => void) => vi.fn()
  const api = {
    assistantMemories: vi.fn<AssistantApi['assistantMemories']>().mockResolvedValue({ ok: true, value: [memory, other] }),
    onMsgStatus: vi.fn(subscribe), onMsgUpdated: vi.fn(subscribe), onConvsUpdated: vi.fn(subscribe)
  }
  vi.stubGlobal('window', { pantry: api })
  const store = useAssistantMemoriesStore()
  expect(api.assistantMemories).not.toHaveBeenCalled()
  assistant.apply({ ...assistant.settings, revision: 1, enabled: true })
  await Promise.resolve()
  expect(store.items).toEqual([memory, other])
  return { assistant, store, api }
}

afterEach(() => vi.unstubAllGlobals())

it('忘记只提交原消息定位，写入失败可重试，成功后保留其他记忆', async () => {
  const { store, api } = await setup()
  api.assistantMemories.mockResolvedValueOnce({ ok: false, error: 'storage' })
    .mockResolvedValueOnce({ ok: true, value: [other] })
  const first = store.act('forget', source)
  const duplicate = store.act('forget', source)
  expect(await first).toBe(false)
  expect(await duplicate).toBe(false)
  expect(api.assistantMemories).toHaveBeenCalledTimes(2)
  expect(api.assistantMemories).toHaveBeenLastCalledWith({
    action: 'forget', source: { convId: 'group:team', msgId: 'q', seq: 12, ts: 88 }
  })
  expect(store.items).toEqual([memory, other])
  expect(store.error).toContain('记忆保存失败')
  expect(await store.act('forget', source)).toBe(true)
  expect(store.items).toEqual([other])
  expect(store.error).toBe('')
})

it('停用后忽略未完成的忘记请求，迟到的成功结果不能恢复其他记忆或提示成功', async () => {
  const { assistant, store, api } = await setup()
  api.assistantMemories.mockResolvedValueOnce({ ok: true, value: [other] })
  const pending = store.act('forget', source)
  expect(store.busy).toBe(true)
  assistant.apply({ ...assistant.settings, revision: 2, enabled: false })
  expect(store.items).toEqual([])
  expect(store.busy).toBe(false)
  expect(await pending).toBe(false)
  expect(store.items).toEqual([])
  expect(store.error).toBe('')
  await store.load()
  expect(await store.act('remember', source)).toBe(false)
  expect(api.assistantMemories).toHaveBeenCalledTimes(2)
})

it('同一消息 ID 的来源定位变化后不再匹配，忘记时发现来源失效只移除该条', async () => {
  const { store, api } = await setup()
  expect(store.find(source)).toEqual(memory)
  for (const patch of [{ convId: 'group:other' }, { seq: 13 }, { ts: 89 }]) {
    expect(store.find({ ...source, ...patch })).toBeUndefined()
  }
  api.assistantMemories.mockResolvedValueOnce({ ok: false, error: 'stale' })
  expect(await store.act('forget', source)).toBe(false)
  expect(store.items).toEqual([other])
  expect(store.error).toContain('原消息已失效')
})

it.each(['正文更新', '撤回'])('原消息%s后立即清空并重新核对，迟到的旧清单不能覆盖新结果', async change => {
  const { store, api } = await setup()
  let finish!: () => void
  api.assistantMemories.mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ ok: true, value: [memory, other] })
  })).mockResolvedValueOnce({ ok: true, value: [other] })
  const old = store.load()
  const message = { id: source.msgId, convId: source.convId }
  if (change === '撤回') api.onMsgStatus.mock.calls[0][0]({ ...message, status: 'recalled' })
  else api.onMsgUpdated.mock.calls[0][0]({ ...message, kind: 'text', text: '改用第三版。' })
  expect(store.items).toEqual([])
  expect(api.assistantMemories).toHaveBeenCalledTimes(3)
  expect(api.assistantMemories).toHaveBeenLastCalledWith({ action: 'list' })
  await Promise.resolve()
  expect(store.items).toEqual([other])
  finish()
  await old
  expect(store.items).toEqual([other])
  expect(store.busy).toBe(false)
})
