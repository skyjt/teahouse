import { effectScope, nextTick, reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAssistantHints } from './use-assistant-hints'

type State = Parameters<typeof useAssistantHints>[1]
const draft = '我看过那份清单了有几条需要确认'
const now = Date.now()
const question = { id: 'm1', ts: now }
let conversation = 0
function setup(partial: Partial<State>, key = String(++conversation)) {
  const state = reactive<State>({ enabled: true, canSend: true, draft: '', ...partial })
  const scope = effectScope()
  const hints = scope.run(() => useAssistantHints(key, state))!
  return { ...hints, state, key, stop: () => scope.stop() }
}

async function advance(ms: number) {
  await nextTick()
  vi.advanceTimersByTime(ms)
  await nextTick()
}

describe('聊天内按需提示', () => {
  beforeEach(() => { vi.useFakeTimers({ now }) })
  afterEach(() => { vi.useRealTimers() })

  it('连发的追问、取消、切窗和卸载都取消未到期的提示', async () => {
    const { showReply, state, stop } = setup({ question })
    await advance(300)
    state.question = { ...question, id: 'm2' }
    await advance(300)
    expect(showReply.value).toBe(false)
    state.question = undefined
    await advance(1000)
    expect(showReply.value).toBe(false)
    state.question = question
    await advance(200)
    state.enabled = false
    await advance(1000)
    expect(showReply.value).toBe(false)
    state.enabled = true
    await advance(480)
    expect(showReply.value).toBe(true)
    state.enabled = false
    await advance(1)
    expect(showReply.value).toBe(false)
    state.enabled = true
    await nextTick()
    stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('迟到的未读确认可以唤回旧问题，收起后相同问题不会复现', async () => {
    const h = setup({ question: { ...question, ts: now - 3600_000 } })
    await advance(1000)
    expect(h.showReply.value).toBe(false)
    h.state.batch = 1
    h.state.unread = 5
    await advance(480)
    expect(h.showReply.value).toBe(true)
    expect(h.showRecap.value).toBe(true)
    h.dismiss('reply')
    expect(h.showReply.value).toBe(false)
    expect(h.showRecap.value).toBe(true)
    h.stop()
    const resumed = setup(h.state, h.key)
    await advance(480)
    expect(resumed.showRecap.value).toBe(false)
    expect(resumed.showReply.value).toBe(false)
    resumed.state.batch = 2
    resumed.state.question = { ...question, id: 'm2' }
    await advance(480)
    expect(resumed.showRecap.value).toBe(true)
    expect(resumed.showReply.value).toBe(true)
    resumed.dismiss('recap')
    expect(resumed.showRecap.value).toBe(false)
    expect(resumed.showReply.value).toBe(true)
  })

  it('一条可核实的未读只提示拟回复，不确定数量时保留最近消息入口', async () => {
    const { showReply, showRecap, state } = setup({ question, unread: 1, batch: 1 })
    await advance(480)
    expect(showRecap.value).toBe(false)
    expect(showReply.value).toBe(true)
    state.unread = 0
    state.batch = 2
    await advance(480)
    expect(showRecap.value).toBe(true)
  })

  it('同一批已出现过的回顾在失焦和编辑后不反复弹，新批次仍可提示', async () => {
    const h = setup({ unread: 3, batch: 5 })
    await advance(480)
    expect(h.showRecap.value).toBe(true)
    h.state.enabled = false
    await advance(1)
    h.state.enabled = true
    await advance(480)
    expect(h.showRecap.value).toBe(false)
    h.state.batch = 6
    await advance(480)
    expect(h.showRecap.value).toBe(true)
    h.state.draft = '准备回复'
    await advance(1)
    h.state.draft = ''
    await advance(480)
    expect(h.showRecap.value).toBe(false)
  })

  it('停笔一秒才提示，群里有新消息不会打断计时或使提示闪烁', async () => {
    const { showRewrite, showReply, showRecap, state } = setup({ question, draft })
    await advance(900)
    expect(showRewrite.value).toBe(false)
    state.draft += '。'
    await advance(800)
    expect(showRewrite.value).toBe(false)
    Object.assign(state, { batch: 1, unread: 3 })
    await advance(200)
    expect(showRewrite.value).toBe(true)
    Object.assign(state, { batch: 2, unread: 4, question: undefined })
    await nextTick()
    expect(showRewrite.value).toBe(true)
    expect(showReply.value || showRecap.value).toBe(false)
    state.canSend = false
    await advance(1100)
    expect(showRewrite.value).toBe(false)
  })

  it('收起后继续写、切换回来都不再提示，清空并开始新稿后恢复', async () => {
    const h = setup({ draft })
    await advance(1000)
    h.dismiss('rewrite')
    h.state.draft += '。'
    await advance(2000)
    expect(h.showRewrite.value).toBe(false)
    h.stop()
    const resumed = setup(h.state, h.key)
    await advance(2000)
    expect(resumed.showRewrite.value).toBe(false)
    resumed.state.draft = ''
    await nextTick()
    resumed.state.draft = draft
    await advance(1000)
    expect(resumed.showRewrite.value).toBe(true)
  })

  it.each(['短句', 'a          b', '😊'.repeat(12), 'https://example.org/report?a=1', '地址 www.example.org/report'])(
    '用户只输入 %s 时不自动建议整理', async text => {
      const { showRewrite } = setup({ draft: text })
      await advance(1100)
      expect(showRewrite.value).toBe(false)
    }
  )
})
