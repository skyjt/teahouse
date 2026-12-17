import { effectScope, nextTick, reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantFollowUp, AssistantResult } from '../../../shared/assistant'
import { useAssistantFollowUp } from './use-assistant-follow-up'

const convId = 'single:lin'
const source = { convId, msgId: 'one', seq: 3, ts: 10, sender: '小林', text: '能帮忙核对验收清单吗？' }
const reply: AssistantFollowUp = { kind: 'reply', source }
type Result = AssistantResult<AssistantFollowUp | null>
const success = (value: AssistantFollowUp | null): Result => ({ ok: true, value })
const scopes = new Set<ReturnType<typeof effectScope>>()
let account = 0

function setup(self = 'me-' + ++account) {
  const state = reactive({ enabled: true, convId, self, latest: 'two', revision: 1, dismissedQuestion: '' })
  const handlers = new Set<(ev: { convId: string }) => void>()
  const subscribe = (fn: (ev: { convId: string }) => void) => {
    handlers.add(fn)
    return () => handlers.delete(fn)
  }
  const perform = vi.fn(async (): Promise<Result> => success(reply))
  vi.stubGlobal('window', { pantry: { assistantFollowUp: perform, onMsgNew: subscribe,
    onMsgStatus: subscribe, onMsgUpdated: subscribe } })
  const scope = effectScope()
  scopes.add(scope)
  const hook = scope.run(() => useAssistantFollowUp(() => state.enabled ? { ...state } : undefined))!
  const notify = (convId: string) => { for (const fn of handlers) fn({ convId }) }
  return { ...hook, state, perform, notify, handlers, stop: () => scope.stop() }
}

async function advance(ms: number) {
  await nextTick()
  await vi.advanceTimersByTimeAsync(ms)
}

describe('跟进提醒的显示时机', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] }) })
  afterEach(() => {
    for (const scope of scopes) scope.stop()
    scopes.clear()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('等当前会话稳定后才读取，取消计时并忽略其它会话的动态', async () => {
    const h = setup()
    await advance(1000)
    h.notify(convId)
    await advance(1100)
    h.notify('group:other')
    expect(h.perform).not.toHaveBeenCalled()
    await advance(300)
    expect(h.perform).toHaveBeenCalledWith({ action: 'check', convId })
    expect(h.item.value).toBe(reply)
    h.opened.value = true
    h.notify('group:other')
    expect(h.opened.value).toBe(true)
    h.notify(convId)
    expect(h.item.value).toBeUndefined()
    expect(h.opened.value).toBe(false)
    h.state.enabled = false
    await advance(400_000)
    expect(h.perform).toHaveBeenCalledOnce()
    expect(h.handlers.size).toBe(0)
  })

  it.each(['停用', '换人', '撤回', '设置', '卸载'])('%s时丢弃迟到的检查结果', async change => {
    const h = setup()
    let finish!: (r: Result) => void
    h.perform.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await advance(1400)
    if (change === '停用') h.state.enabled = false
    if (change === '换人') h.state.convId = 'single:gu'
    if (change === '撤回') h.notify(convId)
    if (change === '设置') h.state.revision++
    if (change === '卸载') h.stop()
    await nextTick()
    finish(success(reply))
    await advance(1)
    expect(h.item.value).toBeUndefined()
  })

  it('只提交收起引用，写入失败也不紧接着显示另一条，下一批可重新检查', async () => {
    const h = setup()
    await advance(1400)
    h.perform.mockRejectedValueOnce(new Error('storage'))
    h.dismiss()
    expect(h.perform).toHaveBeenLastCalledWith({ action: 'dismiss', source: { msgId: 'one', convId, seq: 3, ts: 10 } })
    expect(h.item.value).toBeUndefined()
    await advance(400_000)
    expect(h.perform).toHaveBeenCalledTimes(2)
    h.state.latest = 'three'
    await advance(1400)
    expect(h.perform).toHaveBeenCalledTimes(3)
    h.quiet()
    await advance(400_000)
    expect(h.perform).toHaveBeenCalledTimes(3)
  })

  it.each(['收起', '拟回复', '展开'])('%s后再切回当前会话，不重弹原问题或顺次翻出更早的承诺', async action => {
    const h = setup()
    await advance(1400)
    if (action === '收起') h.dismiss()
    else if (action === '拟回复') h.quiet()
    else h.opened.value = true
    h.stop()
    const resumed = setup(h.state.self)
    await advance(5000)
    expect(resumed.perform).toHaveBeenCalledOnce()
    expect(resumed.item.value).toBeUndefined()
    resumed.state.latest = 'three'
    resumed.perform.mockResolvedValueOnce(success({
      kind: 'promise', source: { ...source, seq: 1, msgId: 'old' }
    }))
    await advance(5000)
    expect(resumed.perform).toHaveBeenCalledTimes(2)
    expect(resumed.item.value).toBeUndefined()
    const next = { ...reply, source: { ...source, seq: 4, msgId: 'new' } }
    resumed.state.latest = 'four'
    resumed.perform.mockResolvedValueOnce(success(next))
    await advance(5000)
    expect(resumed.item.value).toEqual(next)
  })

  it('短时间连续收消息，按会话限频，只检查最后一批；不同审批结果不被旧事项挡住', async () => {
    const h = setup()
    await advance(1400)
    const approval: AssistantFollowUp = { kind: 'approved', source: { ...source, seq: 2, msgId: 'approved' } }
    h.perform.mockResolvedValue(success(approval))
    for (let i = 1; i < 4; i++) {
      h.state.latest = 'new-' + i
      await advance(1500)
    }
    expect(h.perform).toHaveBeenCalledOnce()
    await advance(500)
    expect(h.perform).toHaveBeenCalledTimes(2)
    expect(h.item.value).toEqual(approval)
    h.notify(convId)
    await advance(5000)
    expect(h.item.value).toBeUndefined()
  })

  it('同一设备切换身份时不共享已读标记和检查频率', async () => {
    const h = setup()
    await advance(1400)
    h.quiet()
    h.state.self = 'other'
    await advance(1400)
    expect(h.item.value).toBe(reply)
  })

  it('收起后不轮询，但末行不变时也能收到较早消息的送达或撤回事件', async () => {
    const h = setup()
    await advance(1400)
    h.dismiss()
    await advance(5000)
    expect(h.perform).toHaveBeenCalledTimes(2)
    const result: AssistantFollowUp = { kind: 'approved', source: { ...source, msgId: 'confirmed', seq: 2 } }
    h.perform.mockResolvedValueOnce(success(result))
    h.notify(convId)
    await advance(1400)
    expect(h.item.value).toEqual(result)
  })

  it('迟到的保存结果不收起新提示，点击和原提问一致的书签后才收起', async () => {
    const h = setup()
    const source2 = { ...source, msgId: 'promise', seq: 4 }
    h.perform.mockResolvedValueOnce(success({ kind: 'promise', source: source2, origin: source }))
    await advance(1400)
    h.quiet({ ...source, msgId: 'other' })
    expect(h.item.value?.source).toEqual(source2)
    h.quiet(source)
    expect(h.item.value).toBeUndefined()
  })

  it('读过的事项经过静默期后仍可再提醒，审批通过与退回是两条独立结果', async () => {
    const h = setup()
    await advance(1400)
    h.opened.value = true
    h.stop()
    const reopened = setup(h.state.self)
    await advance(29 * 60_000)
    expect(reopened.item.value).toBeUndefined()
    await advance(2 * 60_000)
    expect(reopened.item.value).toEqual(reply)
    for (const kind of ['returned', 'approved'] as const) {
      const result = { kind, source: { ...source, msgId: kind, seq: 1 } }
      reopened.perform.mockResolvedValueOnce(success(result))
      reopened.notify(convId)
      await advance(5000)
      expect(reopened.item.value).toEqual(result)
    }
  })

  it('当前会话保持空闲时跨过静置门槛，卸载后无残余定时器', async () => {
    const h = setup()
    h.perform.mockResolvedValueOnce(success(null))
    await advance(1400)
    expect(h.item.value).toBeUndefined()
    await advance(300_000)
    expect(h.item.value).toBe(reply)
    h.stop()
    expect(h.handlers.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('同一问题的帮我回复已经收起，或者原话与会话不符时均不打扰', async () => {
    const h = setup()
    h.state.dismissedQuestion = 'one'
    await advance(1400)
    expect(h.item.value).toBeUndefined()
    h.state.dismissedQuestion = ''
    h.perform.mockResolvedValueOnce(success({ ...reply, origin: { ...source, convId: 'single:other' } }))
    await advance(1400)
    expect(h.item.value).toBeUndefined()
    h.notify(convId)
    h.perform.mockResolvedValueOnce(success({ ...reply, source: { ...source, convId: 'single:other' } }))
    await advance(1400)
    expect(h.item.value).toBeUndefined()
  })
})
