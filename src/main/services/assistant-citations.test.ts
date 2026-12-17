import { describe, expect, it } from 'vitest'
import { checkChatAnswer, needsCitations } from './assistant-citations'
import type { Evidence } from './assistant-context'

const ask = { id: 'test', task: 'ask', text: '群里说联调改到几点了？' } as const
const messages: Evidence[] = ['联调原定周四 15:00。', '更正，联调改到周五下午四点，16:00 开始。', '测试进度 80%。', '好的'].map(
  (text, i) => ({ convId: 'group:1', msgId: String(i + 1), authorId: 'internal', conversation: '项目组', sender: '同事',
    kind: 'text', ts: i, mine: false, text, seq: i + 1 }))
const check = (raw: string) => checkChatAnswer(ask, raw, messages, 'hybrid')

describe('聊天查找的引用核对', () => {
  it.each(['谁发过验收清单', ask.text, '昨天有哪些事？', '搜一下群里的通知', 'Who sent the spreadsheet?'])('明确查消息 %s', text => {
    expect(needsCitations({ ...ask, text })).toBe(true)
  })

  it.each(['谁发明了电话？', '翻译这段聊天记录', '帮我写一个群里的通知', '怎么写会议纪要？', '1+1 等于几',
    '帮我写一句收到消息后的回复', '怎样导出收到的内网通附件？', '什么是未读消息？'])('一般问题仍直接回答 %s', text => {
    expect(needsCitations({ ...ask, text, convId: 'group:1' })).toBe(false)
  })

  it.each(['联调定在周五下午4点【２】。', '联调定在星期五 16:00［2］。', '测试进度 80%[3]。'])('接受常见编号和时间表达 %s', text => {
    const result = check(text)
    expect(result.sourceFallback).toBeUndefined()
    expect(result.text).toMatch(/\[\d\]/)
    expect(result.sources).toHaveLength(4)
  })

  it('合并引用逐条可点，重复编号只保留一次', () => {
    expect(check('联调原定周四，改到周五 [1、2，2]。').text).toBe('联调原定周四，改到周五 [1][2]。')
    expect(check('联调改到周五 [1、2，2]。').text).toBe('联调改到周五 [2]。')
  })

  it('即使时间与旧原话一致也不能当作最新安排，历史问题仍可引用原定时间', () => {
    expect(check('联调定在周四 15:00 [1]。').sourceFallback).toBeDefined()
    expect(check('联调定在周四 15:00 [1][2]。').sourceFallback).toBeDefined()
    const question = { ...ask, text: '群里的联调原定在几点？' }
    expect(checkChatAnswer(question, '周四 15:00 [1]。', messages, 'keyword').sourceFallback).toBeUndefined()
  })

  it('环境错误时原话也只给所问环境，不展示错误的测试时间', () => {
    const req = { ...ask, text: '同事说正式环境何时上线？' }
    const rows = [{ ...messages[0], text: '生产环境周五上线。' }, { ...messages[1], text: '测试环境周二上线。' }]
    const answer = checkChatAnswer(req, '周二上线 [2]。', rows, 'hybrid')
    expect(answer.sourceFallback).toEqual([1])
    expect(checkChatAnswer(req, '周二上线 [1]。', rows.slice(1), 'hybrid').search).toBe('local')
  })

  it.each(['同事说那根线放哪儿了？', '同事发过报价单吗？', 'What did she say in the group?'])('同事和群聊查找 %s', text => {
    expect(needsCitations({ ...ask, text })).toBe(true)
  })

  it.each(['怎么导出聊天记录？', '如何清空群聊？', 'How do I export my chats?'])('软件用法仍是普通问题 %s', text => {
    expect(needsCitations({ ...ask, text })).toBe(false)
  })

  it('分别核对每个结论，不能对调两件事的出处，或在引用后追加未核实内容', () => {
    const correct = '原定周四下午三点 [1]。更正为周五 16:00 [2]。'
    expect(check(correct).text).toBe(correct)
    expect(check('原定周四下午三点 [2]。更正为周五 16:00 [1]。').sourceFallback).toBeDefined()
    expect(check('周四 15:00 [1]。改到周六。').sourceFallback).toBeDefined()
    expect(check('定在周四上午三点 [1]。').sourceFallback).toBeDefined()
    expect(check('联调定在周五下午四点 [2]。').sourceFallback).toBeUndefined()
    expect(check('-80% [3]。').sourceFallback).toBeDefined()
    const morning = [{ ...messages[0], text: '周二十点开始。' }]
    expect(checkChatAnswer(ask, '周二 10:00 开始 [1]。', morning, 'keyword').sourceFallback).toBeUndefined()
    expect(checkChatAnswer(ask, '20:00 开始 [1]。', morning, 'keyword').sourceFallback).toBeDefined()
  })

  it('保留原话中的时限和否定，不把未批准说成已经通过', () => {
    const rows = [{ ...messages[0], text: '下午三点半前不能发布。' }]
    const run = (text: string) => checkChatAnswer(ask, text, rows, 'keyword')
    expect(run('15:30 前不能发布 [1]。').sourceFallback).toBeUndefined()
    expect(run('15:30 后不能发布 [1]。').sourceFallback).toBeDefined()
    expect(run('下午三点三十分前可以发布 [1]。').sourceFallback).toBeDefined()
    const original = [{ ...messages[0], text: '还没通过审批。' }]
    expect(checkChatAnswer(ask, '已经通过审批 [1]。', original, 'keyword').sourceFallback).toBeDefined()
  })

  it('更正时间和地点后可以追问地点', () => {
    const rows = [messages[0], { ...messages[1], text: '更正，联调改到周五 16:00，在三楼会议室。' }]
    for (const text of ['联调改到周五 16:00，在三楼会议室[2]。', '在三楼会议室 [2]。']) {
      expect(checkChatAnswer(ask, text, rows, 'keyword').text).toBe(text)
    }
  })

  it.each(['会议在周六', '会议在周六 [99]', '联调 [0]', '联调 [1]【2-3】', '定在 15:00 [2]', '改为周日 [2]', '进度 8% [3]', '明天下午4点 [1]'])('不可核对时只给原话 %s', text => {
    const result = check(text)
    expect(result.sourceFallback).toEqual([2]) // 不混入被更正的安排、另一件事的进度或“好的”
    expect(result.text).not.toContain(text)
    expect(result.search).toBe('hybrid')
    expect(JSON.stringify(result)).not.toContain('internal')
  })

  it('没有原话时不给模型答案', () => {
    const result = checkChatAnswer(ask, '周五 [1]', [], 'none')
    expect(result.search).toBe('local')
    expect(result.text).not.toContain('周五')
    expect(result.sources).toEqual([])
  })

  it('直接问日程和简短更正都能核对，未明确的预算不展示相邻采购金额', () => {
    const req = { ...ask, text: '接口对接改到几点了？' }
    expect(needsCitations(req)).toBe(true)
    const rows = [messages[0], { ...messages[1], text: '改到 17:00。', replyTo: messages[0].msgId }]
    expect(checkChatAnswer(req, '18:00 [2]', rows, 'keyword').sourceFallback).toContain(2)
    const budget = [{ ...messages[0], text: '机房改造下周开始，具体费用等审批。' }, { ...messages[1], text: '采购电脑共 12000 元。' }]
    const query = { ...req, text: '群里说机房改造的预算是多少？' }
    expect(checkChatAnswer(query, '未找到', budget, 'keyword').sourceFallback).toEqual([1])
  })

  it('验收会已取消时不列旧时间，也不能因群名是验收组而列合同消息', () => {
    const rows = [
      { ...messages[0], text: '周三的验收会定在 14:00。' },
      { ...messages[1], text: '周三的验收会取消了，后面时间另行通知。', replyTo: messages[0].msgId },
      { ...messages[2], convId: 'group:other', conversation: '项目验收组', text: '合同原件已交法务部盖章。' }
    ]
    const query = { ...ask, text: '群里定的周三验收会几点开？' }
    expect(checkChatAnswer(query, '照常在周三 14:00 举行 [1]。', rows, 'keyword').sourceFallback).toEqual([2])
  })
})
