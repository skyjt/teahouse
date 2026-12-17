import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { computed, nextTick, reactive, ref, shallowRef, watch } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { AssistantAnswer, AssistantPoint, AssistantSource } from '../../../shared/assistant'
import { assistantError } from '../utils/assistant'
import { progressLabel } from '../utils/assistant-recap'
import { canInsertReply } from '../utils/chat-assistant'
import { tr } from '../utils/i18n'

// 与独立助手的交互回归一样，直接执行组件的事件函数和 watcher。
const script = readFileSync(new URL('../components/ChatAssistant.vue', import.meta.url), 'utf8')
  .split('<script setup lang="ts">')[1].split('</script>')[0]
const code = ts.transpileModule(script.replace(/^import .*$/gm, ''), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 }
}).outputText

const convId = 'group:one'
function source(seq: number, sender: string, text: string): AssistantSource {
  return { convId, msgId: 'm' + seq, seq, ts: seq, sender, text }
}
const lin = source(1, '小林', '清单准备好了吗？')
const gu = source(2, '顾明', '会场定了吗？')
const origin = source(3, '顾明', '谁来打印？')
const taken = source(4, '陈晨', '打印交给我。')
const points: AssistantPoint[] = [
  { source: lin, text: lin.text, progress: 'waiting' },
  { source: gu, text: gu.text, progress: 'waiting' },
  { source: taken, text: taken.text, origin, progress: 'taken' }
]
const answer: AssistantAnswer = { text: '', suggestions: [], points, search: 'none', sources: [lin, gu, taken] }

async function harness() {
  const area = { getBoundingClientRect: () => ({ top: 10 }), focus: vi.fn() }
  const row = { id: 'msg-' + gu.msgId, getBoundingClientRect: () => ({ top: 25 }) }
  const props = reactive({
    convId, draft: '', version: 0, quote: null as string | null, canSend: true, atTail: true,
    area, content: {},
    readDraft: () => ({ version: 0, start: 0, end: 0, mentions: [], text: '' }), writeDraft: vi.fn()
  })
  const chat = reactive({
    activeConvId: convId, selfId: 'me', activeMessages: [], getCachedMessage: vi.fn(),
    jumpToMessageById: vi.fn().mockResolvedValue(true)
  })
  const subscribe = (_handler: (event: object) => void) => vi.fn()
  const api = {
    getMessageById: vi.fn(),
    onMsgNew: vi.fn(subscribe), onMsgUpdated: vi.fn(subscribe), onMsgStatus: vi.fn(subscribe),
    runAssistant: vi.fn().mockResolvedValueOnce({ ok: true, value: answer })
      .mockResolvedValue({ ok: true, value: { ...answer, points: [], suggestions: ['我先确认一下。'] } }),
    cancelAssistant: vi.fn().mockResolvedValue(undefined)
  }
  const assistant = { settings: { enabled: true, excluded: [], revision: 1 }, unread: {}, unreadRevision: {} }
  const page = { addEventListener: vi.fn(), removeEventListener: vi.fn(), getSelection: vi.fn() }
  let id = 0
  const deps = {
    window: { ...page, pantry: api }, document: page, computed, nextTick, ref, shallowRef, watch,
    onBeforeUnmount: vi.fn(), defineProps: () => props, defineEmits: vi.fn(), defineExpose: vi.fn(),
    useAssistantStore: () => assistant, useChatStore: () => chat, usePeersStore: vi.fn(),
    useAssistantHints: () => ({ dismiss: vi.fn(), showRecap: ref(false), showReply: ref(false), showRewrite: ref(false) }),
    useAssistantFollowUp: () => ({ item: shallowRef(), opened: ref(false), quiet: vi.fn(), dismiss: vi.fn() }),
    assistantRequestId: () => String(++id),
    isWindowAttended: () => true, readingPosition: () => ({ row }), assistantError, tr, canInsertReply
  }
  const pane = new Function(...Object.keys(deps), code +
    '\nreturn { run, task, result, canReplyTo, canRecordTodo, findingParts, replyFromRecap, back, root, apply, error, locate }')(...Object.values(deps))
  await pane.run('recap')
  const notify = (event: keyof Pick<typeof api, 'onMsgNew' | 'onMsgStatus'>, msg: object) => {
    const [handler] = api[event].mock.calls.at(-1)!
    handler(msg)
  }
  return { pane, props, api, chat, notify }
}

describe('回顾中的进展与回复', () => {
  it('区分收到、答应、接手、取消和完成，姓名不会决定责任归属', () => {
    expect(progressLabel('waiting', '顾明')).toBe('顾明等我回复')
    expect(progressLabel('promised', '本人')).toBe('我已答应')
    expect(progressLabel('acknowledged', '本人')).toBe('我已回应')
    expect(progressLabel('taken', '顾明')).toBe('顾明已接手')
    expect(progressLabel('cancelled', '顾明')).toBe('已取消')
    expect(progressLabel('done', '顾明')).toBe('已完成')
  })

  it('分别回复同一批的两个问题，返回后恢复原问题的焦点和滚动位置', async () => {
    const { pane, api, props } = await harness()
    const focus = vi.fn()
    pane.root.value = {
      scrollTop: 76, querySelector: vi.fn(),
      querySelectorAll: () => [{ querySelector: vi.fn() }, { querySelector: () => ({ focus }) }]
    }
    pane.replyFromRecap(points[2])
    pane.replyFromRecap({ ...points[0] })
    expect(api.runAssistant).toHaveBeenCalledOnce()
    pane.replyFromRecap(points[1])
    await nextTick()
    expect(api.runAssistant).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 1, task: 'reply', messageId: gu.msgId }))
    pane.root.value.scrollTop = 0
    pane.back()
    await nextTick()
    expect(pane.root.value.scrollTop).toBe(76)
    expect(focus).toHaveBeenCalledOnce()
    pane.replyFromRecap(points[0])
    expect(api.runAssistant).toHaveBeenLastCalledWith(expect.objectContaining({ task: 'reply', messageId: lin.msgId }))
    expect(props.writeDraft).not.toHaveBeenCalled()
  })

  it('已有草稿、冲突引用、不可发送、跨会话或来源异常时不提供操作', async () => {
    const { pane, props, api, chat } = await harness()
    expect(points.map(pane.canReplyTo)).toEqual([true, true, false])
    expect(pane.canReplyTo({ ...points[0], source: { ...lin, convId: 'group:other' } })).toBe(false)
    expect(pane.canReplyTo({ ...points[0], progress: undefined })).toBe(false)
    props.draft = '已写了一半'
    pane.replyFromRecap(points[0])
    props.draft = ''
    props.quote = gu.msgId
    expect(points.map(pane.canReplyTo)).toEqual([false, true, false])
    pane.replyFromRecap(points[0])
    props.canSend = false
    pane.replyFromRecap(points[1])
    props.canSend = true
    chat.getCachedMessage.mockReturnValue({ ...gu, kind: 'text', isMine: false, status: 'recalled' })
    pane.replyFromRecap(points[1])
    expect(api.runAssistant).toHaveBeenCalledOnce()
  })

  it('只为待答问题和本人承诺提供手动记录，不依赖发送权限或改动草稿', async () => {
    const { pane, props } = await harness()
    props.canSend = false
    props.draft = '接下来准备写的消息'
    props.quote = gu.msgId
    expect(points.map(pane.canRecordTodo)).toEqual([true, true, false])
    expect(pane.canRecordTodo({ ...points[0], progress: 'promised', origin })).toBe(true)
    for (const progress of ['acknowledged', 'cancelled', 'done', undefined]) {
      expect(pane.canRecordTodo({ ...points[0], progress })).toBe(false)
    }
    expect(props.writeDraft).not.toHaveBeenCalled()
  })

  it('窄窗内中文句尾一起换行，原话、链接与表情不插入额外字符', async () => {
    const { pane } = await harness()
    expect(pane.findingParts(lin.text)).toEqual(['清单准备好', '了吗？'])
    for (const text of ['👍我来发。', 'https://example.com/', '一起核实…', '今晚八点', '收到', '']) {
      expect(pane.findingParts(text).join('')).toBe(text)
    }
  })

  it('承诺与最初问题须仍是同一会话内可核对的原话', async () => {
    const { pane, chat } = await harness()
    const promise = source(5, '我', '我来打印。')
    const point = { progress: 'promised', text: promise.text, source: promise, origin }
    const mine = { ...promise, kind: 'text', isMine: true, status: 'sent' }
    const theirs = { ...origin, kind: 'text', isMine: false, status: 'sent' }
    chat.getCachedMessage.mockImplementation((_, id) => id === origin.msgId ? theirs : mine)
    expect(pane.canRecordTodo(point)).toBe(true)
    expect(pane.canRecordTodo({ ...point, origin: { ...origin, convId: 'single:other' } })).toBe(false)
    expect(pane.canRecordTodo({ ...point, source: { ...promise, text: '我明天打印。' } })).toBe(false)
    mine.isMine = false
    expect(pane.canRecordTodo(point)).toBe(false)
    mine.isMine = true
    theirs.status = 'recalled'
    expect(pane.canRecordTodo(point)).toBe(false)
  })

  it('回顾期间的新消息阻止旧操作，其他会话不影响本批', async () => {
    const { pane, api, notify } = await harness()
    notify('onMsgNew', { convId: 'single:other' })
    expect(pane.canReplyTo(points[0])).toBe(true)
    expect(pane.canRecordTodo(points[0])).toBe(true)
    notify('onMsgNew', { convId })
    expect(pane.canRecordTodo(points[0])).toBe(false)
    pane.replyFromRecap(points[0])
    expect(api.runAssistant).toHaveBeenCalledOnce()
    expect(pane.result.value).toBe(answer)
  })

  it.each([origin, taken])('跳到进展或最初消息 $msgId，保留原来读到的位置', async source => {
    const { pane, props, api, chat } = await harness()
    api.getMessageById.mockResolvedValue({ ...source, id: source.msgId, status: 'sent' })
    chat.getCachedMessage.mockReturnValue({ ...gu, id: gu.msgId })
    await pane.locate(source)
    expect(chat.jumpToMessageById).toHaveBeenCalledWith(convId, source.msgId,
      { id: gu.msgId, seq: gu.seq, offset: 15 }, expect.any(Function))
    expect(props.area.focus).toHaveBeenCalledOnce()
  })

  it('生成候选后失去发言权限，收起回复并阻止写回', async () => {
    const { pane, props } = await harness()
    pane.replyFromRecap(points[1])
    await nextTick()
    expect(pane.result.value?.suggestions).toEqual(['我先确认一下。'])
    props.canSend = false
    await nextTick()
    expect(pane.task.value).toBeUndefined()
    pane.apply()
    expect(props.writeDraft).not.toHaveBeenCalled()
  })

  it('回顾切到拟回复后初始问题撤回，迟到候选不能写回或恢复已失效回顾', async () => {
    const { pane, props, api, notify } = await harness()
    let finish!: () => void
    api.runAssistant.mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve({ ok: true, value: { ...answer, suggestions: ['迟到的候选'] } })
    }))
    pane.replyFromRecap(points[0])
    await nextTick()
    notify('onMsgStatus', { convId, id: origin.msgId, status: 'recalled' })
    expect(api.cancelAssistant).toHaveBeenCalledWith('2')
    expect(pane.error.value).toBe('原消息不可用')
    finish()
    await nextTick()
    pane.back()
    pane.apply()
    expect(pane.result.value).toBeUndefined()
    expect(props.writeDraft).not.toHaveBeenCalled()
  })
})
