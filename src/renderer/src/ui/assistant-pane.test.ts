import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { AssistantTodo } from '../../../shared/assistant'
import { assistantError } from '../utils/assistant'
import { chatEnterAction } from '../utils/chat-enter'
import { isImeCompositionKey } from '../utils/ime'
import { isPlainEscape } from '../utils/escape'
import { briefTime, separatorTime } from '../utils/time'
import { tr } from '../utils/i18n'
import { briefGroups } from '../utils/assistant-brief'
import { progressLabel } from '../utils/assistant-recap'
import { workLabel } from '../utils/assistant-work'

// 与提及交互测试一样，执行组件的实际事件函数和 watcher，只替换窗口和 IPC。
const source = readFileSync(new URL('../components/AssistantPane.vue', import.meta.url), 'utf8')
  .split('<script setup lang="ts">')[1].split('</script>')[0]
const code = ts.transpileModule(source.replace(/^import .*$/gm, ''), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 }
}).outputText

function harness() {
  const chat = reactive({
    jumpToMessage: vi.fn().mockResolvedValue(true),
    conversationsById: new Map([['single:a', { type: 'single', peerId: 'a' }], ['group:b', { type: 'group', peerId: 'b' }]]),
    pendingRemoval: null as { convId: string } | null
  })
  const assistant = reactive({ settings: {
    revision: 1, enabled: true, name: '马仔', excluded: [] as string[],
    chat: { protocol: 'chat', baseUrl: 'http://127.0.0.1' }
  } })
  const message = { msgId: 'm', convId: 'single:a', seq: 1, sender: '林', ts: Date.now(), text: '今天联调' }
  const todos = reactive({ items: [] as AssistantTodo[], load: vi.fn(), setVisible: vi.fn() })
  const memories = reactive({
    busy: false, error: '', load: vi.fn(), find: vi.fn(), act: vi.fn().mockResolvedValue(true)
  })
  const emit = vi.fn()
  const answer = { text: '今天 [1]', sources: [message], search: 'keyword' }
  const api = {
    onMsgUpdated: vi.fn(), onMsgStatus: vi.fn(), onAssistantDelta: vi.fn(),
    runAssistant: vi.fn().mockResolvedValue({ ok: true, value: answer }),
    cancelAssistant: vi.fn().mockResolvedValue(undefined),
    getMessageById: vi.fn().mockResolvedValue(null)
  }
  let id = 0
  const onActivated = vi.fn()
  const onDeactivated = vi.fn()
  const requestAnimationFrame = vi.fn((_callback: () => void) => 8)
  const cancelAnimationFrame = vi.fn()
  const deps = {
    requestAnimationFrame, cancelAnimationFrame,
    window: { pantry: api }, ref, computed, nextTick, watch, onDeactivated,
    onActivated, onUnmounted: vi.fn(), defineProps: () => ({ settings: { sendKey: 'enter' } }),
    defineEmits: () => emit, useAssistantStore: () => assistant, useChatStore: () => chat,
    useAssistantTodosStore: () => todos, useAssistantMemoriesStore: () => memories,
    useGroupsStore: () => ({ nameOf: () => '项目组' }), usePeersStore: () => ({ byId: vi.fn(), nameOf: () => '林' }),
    useDirectoryStore: vi.fn(), assistantRequestId: () => String(++id), assistantError,
    chatEnterAction, isImeCompositionKey, isPlainEscape, tr, separatorTime, briefTime, briefGroups, progressLabel, workLabel
  }
  const pane = new Function(...Object.keys(deps), code +
    '\nreturn { answerParts, onRead, detached, scrollToEnd, canRetry, cancel, recentHistory,' +
    ' draft, pending, asking, canAsk, log, thread, recent, ask, resume, chooseScope, references, sourceTitle, onKey, examples,' +
    ' pendingCount, openCollection, returnToChat, collection, locate, locateFailed, notice, remember, readableAnswer }')(...Object.values(deps))
  return { pane, assistant, api, chat, answer, message, todos, memories, emit,
    requestAnimationFrame, cancelAnimationFrame,
    enter: onActivated.mock.calls[0][0], leave: onDeactivated.mock.calls[0][0] }
}

async function openedBrief(briefDay = 'today') {
  const env = harness()
  const { pane, api, message } = env
  const local = { search: 'local', briefDay, text: '暂时没有待跟进的事项。', brief: [], sources: [], points: [] }
  api.runAssistant.mockResolvedValueOnce({ ok: true, value: local })
  pane.chooseScope(message.convId)
  pane.draft.value = briefDay === 'today' ? '今日简报' : 'What was left unfinished yesterday?'
  await pane.ask()
  const turn = pane.thread.value.turns[0]
  const possible = { ...message, msgId: 'p', seq: 2, sender: '我', text: '我刚调好了，来试试。' }
  const checked = {
    ...local, search: 'hybrid', text: '找到一条可能的后续。', briefLookup: 'checked',
    brief: [{ kind: 'reply', source: message, possible }], sources: [message, possible]
  }
  pane.draft.value = '我的草稿'
  return { ...env, turn, local, checked, possible }
}

describe('独立助手', () => {
  it('编号指向对应原话，同一条来源只在下方列一次，不解析普通文本里的编号', () => {
    const { pane, answer, message } = harness()
    const other = { ...message, msgId: 'other' }
    const text = '时间 [2][1]。地点 [2]。[99]'
    const result = { ...answer, text, sources: [message, other] }
    expect(pane.answerParts(result)).toEqual([
      { text: '时间 ' }, { text: '[2]', number: 2, source: other }, { text: '[1]', number: 1, source: message },
      { text: '。地点 ' }, { text: '[2]', number: 2, source: other }, { text: '。[99]' }
    ])
    expect(pane.references(result)).toHaveLength(2)
    expect(pane.answerParts({ ...result, search: 'none' })).toEqual([{ text }])
  })

  it('核对失败时复制包含可见原话，追问只携带提示，未展示的来源仍可触发失效', async () => {
    const { pane, api, answer, message } = harness()
    const other = { ...message, msgId: 'other', text: '联调推迟到周五' }
    const result = { ...answer, text: '请核对。', sources: [message, other], sourceFallback: [2] }
    api.runAssistant.mockResolvedValueOnce({ ok: true, value: result })
    pane.draft.value = '群里说了什么'
    await pane.ask()
    expect(pane.readableAnswer(result)).toContain('[2]')
    expect(pane.readableAnswer(result)).toContain(other.text)
    expect(pane.references(result)).toHaveLength(1)
    expect(pane.recentHistory()[1].content).toBe(result.text)
    api.onMsgUpdated.mock.calls[0][0]({ ...message, id: message.msgId, status: 'recalled' })
    expect(pane.thread.value.turns).toHaveLength(0)
  })

  it('同帧只刷新一次，上翻不到一行也暂停跟随，可手动回到底部', async () => {
    const { pane, api, requestAnimationFrame } = harness()
    pane.draft.value = '列清单'
    api.runAssistant.mockReturnValueOnce(new Promise(() => {}))
    pane.log.value = { scrollTop: 0, scrollHeight: 800, clientHeight: 300 }
    void pane.ask()
    await nextTick()
    const el = pane.log.value
    el.scrollTop = 500
    const send = (text: string) => api.onAssistantDelta.mock.calls[0][0]({ id: '1', text })
    send('先')
    send('核对')
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
    requestAnimationFrame.mock.calls[0][0]()
    expect(pane.pending.value.text).toBe('先核对')
    await nextTick()
    el.scrollTop = 480
    pane.onRead()
    send('原话。')
    requestAnimationFrame.mock.calls[1][0]()
    await nextTick()
    expect(el.scrollTop).toBe(480)
    expect(pane.detached.value).toBe(true)
    pane.scrollToEnd()
    await nextTick()
    expect(el.scrollTop).toBe(800)
    expect(pane.detached.value).toBe(false)
    pane.cancel()
  })

  it('失败或取消时清理尚未显示的内容，只有未改动的失败问题才可直接重试', async () => {
    const { pane, api, cancelAnimationFrame } = harness()
    pane.draft.value = '问个问题'
    api.runAssistant.mockRejectedValueOnce(new Error('network'))
    const failed = pane.ask()
    api.onAssistantDelta.mock.calls[0][0]({ id: '1', text: '未完成' })
    await failed
    expect(cancelAnimationFrame).toHaveBeenCalledWith(8)
    expect(pane.canRetry.value).toBe(true)
    expect(pane.draft.value).toBe('问个问题')
    pane.draft.value = '换个问题'
    expect(pane.canRetry.value).toBe(false)
    const cancelled = pane.ask()
    api.onAssistantDelta.mock.calls[0][0]({ id: '2', text: '迟到' })
    pane.cancel()
    await cancelled
    expect(cancelAnimationFrame).toHaveBeenCalledTimes(2)
    expect(pane.canRetry.value).toBe(false)
    expect(pane.thread.value.turns).toHaveLength(0)
  })

  it('待办页切到后台时停止刷新，返回时重新核对进展，回到对话后保持关闭', async () => {
    const { pane, todos, leave, enter } = harness()
    pane.openCollection('todos')
    expect(todos.setVisible).toHaveBeenLastCalledWith(true)
    leave()
    expect(todos.setVisible).toHaveBeenLastCalledWith(false)
    enter()
    expect(todos.setVisible).toHaveBeenLastCalledWith(true)
    expect(todos.load).toHaveBeenCalledTimes(2)
    await pane.returnToChat()
    expect(todos.setVisible).toHaveBeenLastCalledWith(false)
  })

  it.each(['todos', 'memories'] as const)('切换 %s 保留未发问题、追问和查找范围，返回时重新核对原消息', async page => {
    const { pane, todos, memories, api, message } = harness()
    pane.chooseScope(message.convId)
    pane.draft.value = '联调'
    pane.openCollection(page)
    await pane.ask()
    expect(api.runAssistant).not.toHaveBeenCalled()
    expect((page === 'todos' ? todos : memories).load).toHaveBeenCalledOnce()
    pane.returnToChat()
    expect(pane.draft.value).toBe('联调')
    await pane.ask()
    pane.draft.value = '几点？'
    pane.openCollection(page)
    expect(pane.collection.value).toBe(page)
    api.getMessageById.mockResolvedValue({ ...message, status: 'sent' })
    await pane.returnToChat()
    expect(api.getMessageById).toHaveBeenCalledWith(message.msgId)
    expect(pane.collection.value).toBeUndefined()
    expect(pane.draft.value).toBe('几点？')
    expect(pane.thread.value.convId).toBe(message.convId)
    expect(pane.recent.value[0]).toBe(pane.thread.value)
  })

  it('待处理数只跟随清单状态，定位失败不覆盖问答提示，退出后忽略迟到跳转', async () => {
    const { pane, todos, chat, message, emit } = harness()
    todos.items.push({ source: message, status: 'pending', updatedAt: 1, progress: 'done' })
    expect(pane.pendingCount.value).toBe(1)
    todos.items[0].status = 'cancelled'
    expect(pane.pendingCount.value).toBe(0)
    pane.openCollection('todos')
    chat.jumpToMessage.mockResolvedValueOnce(false)
    await pane.locate(message)
    expect(pane.locateFailed.value).toBe(true)
    expect(pane.notice.value).toBe('')
    const locating = pane.locate(message)
    pane.returnToChat()
    await locating
    expect(emit).not.toHaveBeenCalled()
    pane.openCollection('todos')
    await pane.locate(message)
    expect(chat.jumpToMessage).toHaveBeenCalledWith(message.convId, message.seq, message.msgId, expect.any(Function))
    expect(emit).toHaveBeenCalledWith('located')
  })

  it.each(['完成', '离开', '切换范围', '来源失效'])('长对话分批核对原话，%s 后不再发起读取', async action => {
    const { pane, api, message, answer, leave } = harness()
    const sources = Array.from({ length: 96 }, (_, i) => ({ ...message, msgId: String(i), seq: i + 1 }))
    for (let i = 0; i < sources.length; i += 6) {
      const value = { ...answer, sources: [message, ...sources.slice(i, i + 6)] }
      api.runAssistant.mockResolvedValueOnce({ ok: true, value })
      pane.draft.value = '联调进展'
      await pane.ask()
    }
    let reading = 0, peak = 0
    api.getMessageById.mockImplementation(async (id: string) => {
      peak = Math.max(peak, ++reading)
      await Promise.resolve()
      reading--
      if (action === '来源失效' && id === message.msgId) return null
      return { ...(id === message.msgId ? message : sources[Number(id)]), id, status: 'sent' }
    })
    pane.draft.value = '继续追问'
    const restoring = pane.resume(pane.recent.value[0])
    expect(pane.canAsk.value).toBe(false)
    if (action === '离开') leave()
    if (action === '切换范围') pane.chooseScope('group:b')
    await restoring
    expect(peak).toBeLessThanOrEqual(8)
    expect(api.getMessageById).toHaveBeenCalledTimes(action === '完成' ? sources.length + 1 : peak)
    expect(pane.recent.value).toHaveLength(action === '来源失效' ? 0 : 1)
    expect(pane.thread.value.turns).toHaveLength(action === '完成' || action === '离开' ? 16 : 0)
    expect(pane.draft.value).toBe('继续追问')
    expect(pane.canAsk.value).toBe(true)
  })

  it('简报示例保留四个入口，复制包含收起的进展，追问只带概览', async () => {
    const { pane, api, message } = harness()
    expect(pane.examples.value.map((item: { text: string }) => item.text)).toEqual([
      '今天有什么需要我跟进的？', '昨天有哪些事情还没处理？', '谁还在等我回复？', '最近有哪些项目进展？'
    ])
    const first = { ...message, convId: 'group:b', msgId: 'first-id', seq: 2, sender: '小陈', text: '清单我来发。' }
    const last = { ...first, msgId: 'last-id', seq: 3, sender: '杨', text: '清单不用发了。' }
    const value = {
      search: 'local', text: '今天查到两件事。', sources: [message, first, last], points: [],
      brief: [
        { kind: 'updated', source: first, latest: { kind: 'cancelled', source: last } },
        { kind: 'reply', source: message }
      ]
    }
    api.runAssistant.mockResolvedValueOnce({ ok: true, value })
    pane.draft.value = pane.examples.value[0].text
    await pane.ask()
    const copy = pane.readableAnswer(value)
    expect(copy).toMatch(/等我答复.*今天联调.*已有进展.*项目组.*小陈.*清单我来发。.*已取消.*杨.*清单不用发了。/s)
    expect(copy).not.toContain('last-id')
    expect(pane.readableAnswer({ ...value, brief: [] })).toBe(value.text)
    pane.draft.value = '是哪份清单？'
    await pane.ask()
    expect(api.runAssistant.mock.calls[1][0].history).toEqual([
      { role: 'user', content: pane.examples.value[0].text }, { role: 'assistant', content: value.text }
    ])
    api.onMsgStatus.mock.calls[0][0]({ convId: last.convId, id: last.msgId, status: 'recalled' })
    expect(pane.thread.value.turns).toHaveLength(0)
    expect(pane.recent.value).toHaveLength(0)
  })

  it.each([
    ['today', '今天有什么需要我跟进的？', 'hybrid'],
    ['yesterday', '昨天有哪些事情还没处理？', 'keyword']
  ])('%s 空简报可按原范围单独查找，原位更新、复制后续，追问只传概览', async (day, text, search) => {
    const { pane, api, turn, message, checked, possible } = await openedBrief(day)
    const question = turn.question
    api.runAssistant.mockResolvedValueOnce({ ok: true, value: { ...checked, search } })
    pane.log.value = { scrollTop: 175, scrollHeight: 400, clientHeight: 200 }
    const request = pane.ask(turn)
    expect(api.runAssistant.mock.calls[1][0]).toEqual({ id: '2', revision: 1, task: 'ask', text, convId: message.convId, briefLookup: true })
    expect(pane.pending.value.lookup).toBe(turn)
    expect(pane.asking.value).toBeUndefined()
    expect(pane.canAsk.value).toBe(false)
    void pane.ask(turn)
    void pane.ask()
    expect(api.runAssistant).toHaveBeenCalledTimes(2)
    api.onAssistantDelta.mock.calls[0][0]({ id: '2', text: '忽略流式响应' })
    expect(pane.pending.value.text).toBe('')
    pane.draft.value = '改过的草稿'
    await request
    await nextTick()
    expect(pane.log.value.scrollTop).toBe(175)
    expect(pane.draft.value).toBe('改过的草稿')
    expect(pane.thread.value.turns).toEqual([{ question, answer: { ...checked, search } }])
    expect(pane.recent.value[0].turns[0]).toBe(turn)
    expect(pane.readableAnswer(turn.answer)).toMatch(/等我答复.*今天联调.*可能的后续.*我刚调好了/s)
    expect(pane.references({ ...turn.answer, text: '[1]' })).toEqual([])
    await pane.ask()
    expect(api.runAssistant.mock.calls[2][0].history).toEqual([
      { role: 'user', content: question }, { role: 'assistant', content: checked.text }
    ])
    api.getMessageById.mockResolvedValueOnce({ ...message, status: 'sent' })
    await pane.resume(pane.recent.value[0])
    expect(api.getMessageById).toHaveBeenCalledWith(possible.msgId)
    expect(pane.recent.value).toHaveLength(0)
  })

  it('旧简报可反复查找，未匹配和回退保留返回说明，请求失败保留上次回答', async () => {
    const { pane, api, turn, local, checked } = await openedBrief()
    api.runAssistant.mockResolvedValueOnce({ ok: true, value: checked })
    await pane.ask(turn)
    await pane.ask()
    const later = pane.thread.value.turns[1].answer
    for (const briefLookup of ['empty', 'fallback']) {
      const value = { ...local, briefLookup, text: '本机概览 ' + briefLookup }
      api.runAssistant.mockResolvedValueOnce({ ok: true, value })
      await pane.ask(turn)
      expect(turn.answer).toEqual(value)
      expect(pane.readableAnswer(turn.answer)).toBe(value.text)
    }
    pane.draft.value = '保留问题'
    api.runAssistant.mockResolvedValueOnce({ ok: false, error: 'network' })
    await pane.ask(turn)
    expect(pane.notice.value).toBe(assistantError('network'))
    expect(turn.answer.briefLookup).toBe('fallback')
    expect(pane.draft.value).toBe('保留问题')
    expect(pane.thread.value.turns).toHaveLength(2)
    expect(pane.thread.value.turns[1].answer).toBe(later)
  })

  it.each(['Esc', '离开', '切换范围', '打开待办', '撤回', '排除', '停用'])('%s 后取消查找，忽略迟到结果', async action => {
    const { pane, api, assistant, message, turn, local, checked, leave } = await openedBrief()
    api.runAssistant.mockResolvedValueOnce({ ok: true, value: checked })
    const request = pane.ask(turn)
    if (action === 'Esc') pane.onKey({ key: 'Escape', preventDefault: vi.fn() })
    if (action === '离开') leave()
    if (action === '切换范围') pane.chooseScope('group:b')
    if (action === '打开待办') pane.openCollection('todos')
    if (action === '撤回') api.onMsgUpdated.mock.calls[0][0]({ convId: message.convId, id: message.msgId, status: 'recalled' })
    if (action === '排除') assistant.settings = { ...assistant.settings, revision: 2, excluded: [message.convId] }
    if (action === '停用') assistant.settings = { ...assistant.settings, revision: 2, enabled: false }
    await request
    expect(api.cancelAssistant).toHaveBeenCalledWith('2')
    expect(pane.pending.value).toBeUndefined()
    expect(turn.answer).toEqual(local)
    if (action !== '停用') expect(pane.draft.value).toBe('我的草稿')
  })

  it('仅撤回可能的后续也会使整轮简报失效', async () => {
    const { pane, api, turn, checked, possible } = await openedBrief()
    api.runAssistant.mockResolvedValueOnce({ ok: true, value: checked })
    await pane.ask(turn)
    api.onMsgStatus.mock.calls[0][0]({ convId: possible.convId, id: possible.msgId, status: 'recalled' })
    expect(pane.thread.value.turns).toHaveLength(0)
    expect(pane.recent.value).toHaveLength(0)
    expect(pane.notice.value).toBe('来源已失效，请重新提问。')
  })

  it('复制进展包含原话和状态，追问不携带整段本地时间线', async () => {
    const { pane, api, message } = harness()
    const last = { ...message, msgId: 'hidden-id', text: '改到周三。', seq: 2 }
    const value = {
      search: 'local', text: '一条线索', sources: [message, last], points: [],
      work: [{ events: [{ kind: 'scheduled', source: message }, { kind: 'rescheduled', source: last }] }]
    }
    api.runAssistant.mockResolvedValueOnce({ ok: true, value })
    pane.draft.value = '星河项目怎么样了？'
    await pane.ask()
    const copy = pane.readableAnswer(value)
    expect(copy).toContain(message.text)
    expect(copy).toContain('已改期')
    expect(copy).toContain(last.text)
    expect(copy).not.toContain('hidden-id')
    pane.draft.value = '后来呢？'
    await pane.ask()
    expect(api.runAssistant.mock.calls[1][0].history[1].content).toBe(value.text)
  })

  it('盘点后的追问保留当前结论和所指的原话，不传内部消息 ID', async () => {
    const { pane, api, message } = harness()
    const handoff = { ...message, msgId: 'hidden-id', text: '我来发，你不用发了。' }
    api.runAssistant.mockResolvedValueOnce({ ok: true, value: {
      search: 'local', text: '找到一项', sources: [message, handoff],
      points: [{ progress: 'taken', source: handoff, origin: message, text: handoff.text }]
    } })
    pane.draft.value = '谁接手了？'
    await pane.ask()
    pane.draft.value = '是哪一次？'
    await pane.ask()
    const answer = api.runAssistant.mock.calls[1][0].history[1].content
    expect(answer).toContain('林已接手')
    expect(answer).toContain(message.text)
    expect(answer).toContain(handoff.text)
    expect(answer).not.toContain('hidden-id')
  })

  it('追问保留用户问题，兼容联系人和条数不进入历史，新增排除项后清理旧统计', async () => {
    const { pane, api, assistant } = harness()
    const queryToken = 'a'.repeat(32)
    pane.draft.value = '之前的话题'
    await pane.ask()
    api.runAssistant.mockResolvedValueOnce({ ok: true, value: {
      inbox: true, queryToken, search: 'local', sources: [], points: [], text: '小林（内网通）3 条'
    } })
    pane.draft.value = '今天谁给我发过消息？'
    await pane.ask()
    pane.draft.value = '帮我写个通知'
    await pane.ask()
    const history = JSON.stringify(api.runAssistant.mock.calls[2][0].history)
    expect(api.runAssistant.mock.calls[2][0].queryToken).toBe(queryToken)
    expect(history).not.toContain(queryToken)
    expect(history).toContain('今天谁给我发过消息？')
    expect(history).not.toMatch(/小林|内网通|3 条/)
    assistant.settings = { ...assistant.settings, revision: 2, excluded: ['compat:ipmsg:192.0.2.1'] }
    expect(pane.recent.value).toHaveLength(0)
    expect(pane.thread.value.turns).toHaveLength(0)
  })

  it('群消息撤回时作废无原话引用的群统计及其查询标记', async () => {
    const { pane, api } = harness()
    api.runAssistant.mockResolvedValueOnce({ ok: true, value: {
      inbox: true, queryToken: 'b'.repeat(32), search: 'local', sources: [], points: [], text: '今天收到 1 条群聊消息。'
    } })
    pane.chooseScope('group:b')
    pane.draft.value = '今天收到几条群聊消息？'
    await pane.ask()
    const status = api.onMsgStatus.mock.calls[0][0]
    status({ convId: 'single:a', id: 'other', status: 'recalled' })
    expect(pane.thread.value.turns).toHaveLength(1)
    status({ convId: 'group:b', id: 'message', status: 'recalled' })
    expect(pane.thread.value.turns).toHaveLength(0)
    pane.draft.value = '重新查一下'
    await pane.ask()
    expect(api.runAssistant.mock.calls[1][0].queryToken).toBeUndefined()
  })

  it('组词不提交，追问携带对话，切换范围保留草稿并舍弃旧上下文', async () => {
    const { pane, api } = harness()
    pane.draft.value = '联调'
    pane.onKey({ key: 'Enter', keyCode: 229 })
    expect(api.runAssistant).not.toHaveBeenCalled()
    await pane.ask()
    pane.draft.value = '几点？'
    await pane.ask()
    expect(api.runAssistant.mock.calls[1][0].history.map((m: { content: string }) => m.content)).toEqual(['联调', '今天 [1]'])
    pane.draft.value = '谁参加？'
    pane.chooseScope('group:b')
    await pane.ask()
    expect(api.runAssistant.mock.calls[2][0]).toMatchObject({ text: '谁参加？', convId: 'group:b', history: [] })
    expect(pane.thread.value.turns).toHaveLength(0) // 不能接受另一个会话的来源
  })

  it.each(['离开页面', '打开待办', '打开个人记忆'])('%s 会取消请求、保留原问题并忽略迟到结果', async action => {
    const { pane, api, leave } = harness()
    pane.draft.value = '提问'
    const request = pane.ask()
    if (action === '离开页面') leave()
    else pane.openCollection(action === '打开待办' ? 'todos' : 'memories')
    api.onAssistantDelta.mock.calls[0][0]({ id: '1', text: '迟到的回答' })
    await request
    expect(api.cancelAssistant).toHaveBeenCalledWith('1')
    expect(pane.pending.value).toBeUndefined()
    expect(pane.recent.value).toHaveLength(0)
    expect(pane.draft.value).toBe('提问')
  })

  it('等待撤销删除时取消全局查询，仅允许选择其他会话', async () => {
    const { pane, api, chat } = harness()
    pane.draft.value = '提问'
    const request = pane.ask()
    chat.pendingRemoval = { convId: 'group:b' }
    expect(api.cancelAssistant).toHaveBeenCalledWith('1')
    await request
    await pane.ask()
    pane.chooseScope('group:b')
    await pane.ask()
    expect(api.runAssistant).toHaveBeenCalledTimes(1)
    pane.chooseScope('single:a')
    await pane.ask()
    expect(api.runAssistant).toHaveBeenCalledTimes(2)
    expect(pane.thread.value.turns).toHaveLength(1)
  })

  it.each(['撤回', '排除', '停用', '换协议', '来源已删除'])('%s 后清理最近问题及回答', async action => {
    const { pane, assistant, api, message } = harness()
    pane.draft.value = '联调'
    await pane.ask()
    expect(pane.recent.value).toHaveLength(1)
    const s = assistant.settings
    if (action === '撤回') api.onMsgStatus.mock.calls[0][0]({ convId: message.convId, id: message.msgId, status: 'recalled' })
    if (action === '排除') assistant.settings = { ...s, revision: 2, excluded: [message.convId] }
    if (action === '停用') assistant.settings = { ...s, revision: 2, enabled: false }
    if (action === '换协议') assistant.settings = { ...s, revision: 2, chat: { ...s.chat, protocol: 'claude' } }
    if (action === '来源已删除') await pane.resume(pane.recent.value[0])
    await nextTick()
    expect(pane.recent.value).toHaveLength(0)
    expect(pane.thread.value.turns).toHaveLength(0)
  })

  it('只把实际引用的编号显示为来源，私聊姓名相同时只展示一次', () => {
    const { pane, answer, message } = harness()
    expect(pane.references({ ...answer, text: '无引用' })).toEqual([])
    expect(pane.references({ ...answer, sources: [message, { ...message, msgId: 'other' }] }))
      .toEqual([{ source: message, number: 1, action: { saved: false, label: '记住这条' } }])
    expect(pane.sourceTitle(message).match(/林/g)).toHaveLength(1)
    expect(pane.sourceTitle(message, 'waiting')).not.toContain('林')
    const inGroup = { ...message, convId: 'group:b' }
    expect(pane.sourceTitle(inGroup, 'taken')).toContain('项目组')
    expect(pane.sourceTitle(inGroup, 'taken')).not.toContain('林')
    expect(pane.sourceTitle(inGroup, 'cancelled')).toContain('林')
  })

  it('从待办切到记忆后暂停待办刷新，忽略前页的定位，返回时重新加载记忆', async () => {
    const { pane, todos, memories, message, emit, leave, enter } = harness()
    pane.openCollection('todos')
    const locating = pane.locate(message)
    pane.openCollection('memories')
    await locating
    expect(emit).not.toHaveBeenCalled()
    expect(todos.setVisible).toHaveBeenLastCalledWith(false)
    await pane.locate(message)
    expect(emit).toHaveBeenCalledWith('located')
    leave()
    enter()
    expect(pane.collection.value).toBe('memories')
    expect(memories.load).toHaveBeenCalledTimes(2)
    expect(todos.load).toHaveBeenCalledOnce()
    expect(memories.act).not.toHaveBeenCalled()
  })

  it('只记住用户点击的完整文字引用，文件和截断原话仅能定位，已记住时不重复写入', async () => {
    const { pane, memories, answer, message } = harness()
    const file = { ...message, file: true, msgId: 'file' }
    const cut = { ...message, truncated: true, msgId: 'long' }
    const result = { ...answer, text: '[1] [2] [3] [4]', sources: [message, file, cut] }
    expect(pane.references({ ...result, search: 'local' })).toEqual([])
    expect(pane.references(result)).toMatchObject([
      { source: message, action: { label: '记住这条' } }, { source: file, action: undefined }, { source: cut, action: undefined }
    ])
    await pane.remember(file)
    await pane.remember(cut)
    memories.busy = true
    await pane.remember(message)
    expect(memories.act).not.toHaveBeenCalled()
    memories.busy = false
    await pane.remember(message)
    expect(memories.act).toHaveBeenCalledWith('remember', message)
    memories.find.mockReturnValue({ source: message, createdAt: 10 })
    expect(pane.references(answer)[0].action).toEqual({ saved: true, label: '已记住' })
    await pane.remember(message)
    expect(memories.act).toHaveBeenCalledOnce()
  })

  it('记住失败给出原因，不把迟到的提示带到新页面', async () => {
    const { pane, memories, message } = harness()
    memories.act.mockResolvedValue(false)
    memories.error = '原消息已失效'
    await pane.remember(message)
    expect(pane.notice.value).toBe(memories.error)
    const retry = pane.remember(message)
    pane.openCollection('memories')
    await retry
    expect(pane.notice.value).toBe('')
  })
})
