import { describe, expect, it } from 'vitest'
import type { Evidence } from './assistant-context'
import { conversationProgress, progressAnswer, progressQuery } from './assistant-progress'
import { taskAnswer, taskPrompt } from './assistant-tasks'

const convId = 'group:local'
const recap = { id: 'test', task: 'recap', convId } as const
function msg(seq: number, text: string, from = 'chen', reply?: number): Evidence {
  return {
    msgId: 'id-' + seq, convId, kind: 'text', ts: 100000 + 60000 * seq, seq, text, authorId: 'node-' + from,
    sender: from === 'self' ? '本人' : '同名', mine: from === 'self', conversation: '项目组',
    replyTo: reply ? 'id-' + reply : undefined
  }
}
const question = { ...msg(1, '@周宁 中午前能把验收清单发到群里吗？'), addressed: true }
const promise = msg(2, '中午前不一定能发，下午两点前给准信。', 'self')
const handoff = msg(3, '我来发，你不用发了。', 'lin', 1)
const other = { ...msg(4, '@周宁 能帮忙核对一下访客账号吗？', 'wu'), addressed: true }

describe('沿原话核实沟通进展', () => {
  it.each(['收到', '收到，我先看看。', '明白了', '好的', '三点半。', '我还没确认', '中午前不一定能发'])(
    '本人只回了「%s」不算答应交付', text => {
      const rows = [question, msg(2, text, 'self')]
      expect(conversationProgress(rows).map(p => p.progress)).toEqual(['acknowledged'])
      expect(progressAnswer('waiting', rows).points).toHaveLength(0)
      expect(progressAnswer('promised', rows).points).toHaveLength(0)
    }
  )

  it('保留答复期限的原话，不改写成交付承诺；后来转交不抹去本人曾经的承诺', () => {
    const initial = [question, promise]
    expect(conversationProgress(initial).map(p => p.progress)).toEqual(['promised'])
    const completed = progressAnswer('promised', [...initial, handoff])
    expect(completed.points).toMatchObject([{ progress: 'taken', text: handoff.text, origin: { text: promise.text } }])
    expect(completed.sources.map(s => s.msgId)).toEqual(['id-1', 'id-2', 'id-3'])
    expect(JSON.stringify(completed)).not.toMatch(/node-|authorId|addressed|replyTo/)
  })

  it('盘点保留真实承诺的进展，排除告知快递单号的消息和来源', () => {
    const notice = { ...msg(4, '我发你的快递单号是YT923456，别忘记取件。', 'self'), convId: 'single:lin' }
    const answer = progressAnswer('promised', [question, promise, handoff, notice])
    expect(answer.points).toMatchObject([{ progress: 'taken', origin: { msgId: promise.msgId } }])
    expect(answer.sources.map(s => s.msgId)).toEqual([question.msgId, promise.msgId, handoff.msgId])
  })

  it('引用早先的问题只改对应的一件，按入库顺序处理后来接手、撤销', () => {
    const withdrawn = msg(6, '不用打印了。', 'chen', 1)
    const rows = [handoff, question, other, promise, withdrawn]
    expect(conversationProgress(rows).map(p => p.progress)).toEqual(['cancelled', 'waiting'])
    expect(progressAnswer('waiting', rows).points[0].source.msgId).toBe(other.msgId)
    expect(progressAnswer('changes', rows).points[0].source.msgId).toBe(withdrawn.msgId)
  })

  it('同名成员、另一个群、没有原文的引用不能替当前接手人报完成', () => {
    const done = msg(5, '已发到群里。', 'lin', 3)
    for (const change of [
      { authorId: 'node-other' }, { convId: 'group:other' }, { orphanReply: true, replyTo: undefined },
      { truncated: true }, { replyTo: 'missing' }, { kind: 'file' }
    ]) {
      expect(conversationProgress([question, handoff, { ...done, ...change }])[0].progress).toBe('taken')
    }
    expect(conversationProgress([question, handoff, done])[0].progress).toBe('done')
  })

  it('两个待确认的问题之间有同名发言人，短应答不用邻近顺序强行归属', () => {
    const rows = [question, other, msg(5, '收到', 'self')]
    expect(progressAnswer('waiting', rows).points.map(p => p.source.msgId)).toEqual(['id-4', 'id-1'])
    expect(progressAnswer('waiting', [...rows, msg(6, '收到', 'self', 1)]).points.map(p => p.source.msgId)).toEqual(['id-4'])
  })

  it('连续消息、明确对象、交叉话题采用不同的证据；跨时段或不连续的检索片段不靠相邻推断', () => {
    const short = msg(2, '十一点我发', 'self')
    expect(conversationProgress([question, short])).toHaveLength(1)
    expect(conversationProgress([question, short], false)).toHaveLength(2)
    expect(conversationProgress([question, { ...short, ts: question.ts + 3600000 }])).toHaveLength(2)
    const rows = [question, other, msg(5, '我明天上午发验收清单。', 'self')]
    expect(progressAnswer('waiting', rows).points.map(p => p.source.msgId)).toEqual(['id-4'])
    expect(conversationProgress([question, msg(2, '我明天发采购清单。', 'self')])).toHaveLength(2)
    expect(conversationProgress([question, msg(2, '我也有一份。', 'lin')])[0].progress).toBe('waiting')
  })

  it('区分紧邻但不同的动作，简称只在能唯一对应时生效', () => {
    expect(conversationProgress([other, msg(5, '我来接手打印。', 'lin')])[0].progress).toBe('waiting')
    expect(conversationProgress([question, msg(2, '我来打印验收清单。', 'lin')])[0].progress).toBe('waiting')
    expect(conversationProgress([question, msg(2, '我来发。', 'lin')])[0].progress).toBe('taken')
    const cancel = msg(3, '这份清单不用发了。')
    expect(conversationProgress([question, cancel])[0].progress).toBe('cancelled')
    const second = { ...msg(2, '@周宁 能发采购清单吗？'), addressed: true }
    expect(conversationProgress([question, second, cancel]).map(p => p.progress)).toEqual(['waiting', 'waiting'])
  })

  it('后续通知明确提及本人时才能接走原问题，引用中点别人的名不作数', () => {
    const change = msg(2, '@周宁 我来发，你不用发了。', 'lin', 1)
    expect(conversationProgress([question, change])[0].progress).toBe('waiting')
    expect(conversationProgress([question, { ...change, replyTo: undefined, directText: '我来发，你不用发了。' }])[0].progress).toBe('taken')
  })

  it('预览仅折叠已核实的开头称呼，保留正文中的称呼和原始来源', () => {
    const direct = { ...question, text: '@周 宁，能发清单吗？', directText: ' ，能发清单吗？' }
    const point = progressAnswer('waiting', [direct]).points[0]
    expect(point.text).toBe('能发清单吗？')
    expect(point.source.text).toBe(direct.text)
    const middle = { ...question, text: '请 @周宁 发清单好吗？', directText: '请   发清单好吗？' }
    expect(progressAnswer('waiting', [middle]).points[0].text).toBe(middle.text)
  })

  it('群里手输同名和全员不产生本人进展，模型不能授予回复权限', () => {
    const rows = [{ ...question, addressed: undefined }, msg(2, '@所有人 谁能发清单？')]
    const raw = '{"points":[{"source":1,"text":"你已答应中午前发","progress":"waiting","origin":2}]}'
    const result = taskAnswer(recap, raw, rows, 'none')
    expect(result.points[0].text).toContain(question.text)
    expect(result.points[0].progress).toBeUndefined()
    expect(result.points[0].origin).toBeUndefined()
    const invented = '{"points":[{"source":2,"text":"你已经答应发清单"}]}'
    expect(taskAnswer(recap, invented, rows, 'none').points[0].text).toContain(rows[1].text)
  })

  it('回顾替换旧结论、补回遗漏问题；不从模型推断已发和金额', () => {
    const rows = [question, promise, handoff, other]
    const raw = '{"points":[{"source":1,"text":"请本人交付"},{"source":2,"text":"本人已发出 50 份"},{"source":3,"text":"仍在等我"}]}'
    const result = taskAnswer(recap, raw, rows, 'none')
    expect(result.points).toMatchObject([
      { progress: 'waiting', text: other.text, source: { msgId: 'id-4' } },
      { progress: 'taken', text: handoff.text, source: { msgId: 'id-3' }, origin: { msgId: 'id-1' } }
    ])
    expect(() => taskAnswer(recap, '{"points":[{"source":99,"text":"冒充"}]}', rows, 'none')).toThrow('format')
    expect(taskAnswer(recap, '{"points":[]}', rows, 'none').points).toEqual(result.points)
  })

  it('只向模型说明匿名序号、是否明确问我和进展来源，不暴露本机标识', () => {
    const prompt = taskPrompt(recap, [question, promise, handoff, other], '小马', '周宁')
    const raw = prompt.messages[0].content
    expect(raw).not.toMatch(/node-|group:local|id-\d|authorId|msgId/)
    const { messages, progress } = JSON.parse(raw)
    expect(messages[0].addressed).toBe(true)
    expect(messages[0].author).not.toBe(messages[2].author)
    expect(progress).toContainEqual({ state: 'taken', evidence: [1, 2, 3] })
    expect(progress).toContainEqual({ state: 'waiting', evidence: [4] })
  })
})

describe('独立助手进展盘点', () => {
  it('识别中英文入口，带人名、日期、额外条件的提问仍走原有查找', () => {
    for (const q of ['谁还在等我回复？', '谁在等我答复', '还有谁在等我回应', 'Who is still waiting for my reply?']) {
      expect(progressQuery(q)).toBe('waiting')
    }
    expect(progressQuery('我答应过哪些事？')).toBe('promised')
    expect(progressQuery('我承诺了什么？')).toBe('promised')
    expect(progressQuery('我真正答应过哪些事情？')).toBe('promised')
    expect(progressQuery('哪些事已转交或取消？')).toBe('changes')
    expect(progressQuery('哪些事有人接手了？')).toBe('taken')
    expect(progressQuery('哪些事情已经有人接手了？')).toBe('taken')
    for (const q of ['昨天谁还在等我回复？', '我答应小王了吗？', '我答应过哪些事，按日期整理', '帮我写一份承诺书']) {
      expect(progressQuery(q)).toBeUndefined()
    }
  })

  it('仅返回当前涉及的原文，盘点最多六项，空结果不声称从未发生', () => {
    const rows = Array.from({ length: 9 }, (_, i) => ({ ...question, msgId: String(i), seq: i }))
    const answer = progressAnswer('waiting', rows)
    expect(answer.points).toHaveLength(6)
    expect(answer.sources.map(row => row.msgId)).toEqual(['8', '7', '6', '5', '4', '3'])
    expect(answer.text).toContain('最近 6 条')
    expect(progressAnswer('taken', rows).text).toContain('最近 9 条')
    expect(progressAnswer('promised', []).text).toContain('当前范围')
  })
})
