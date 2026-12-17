import { describe, expect, it } from 'vitest'
import type { Evidence } from './assistant-context'
import { taskAnswer } from './assistant-tasks'
import { groundedRecap, groundedReply, preservesDraft } from './assistant-writing'

const convId = 'group:planning'
const question: Evidence = {
  convId, msgId: 'plan', conversation: '验收组', seq: 7, ts: 1000,
  text: '验收清单明天能提交吗？', kind: 'text', sender: '林清', mine: false, addressed: true
}
function suggestions(values: string[], rows: Evidence[] = [question]) {
  return taskAnswer({ task: 'reply', id: 'reply', convId, messageId: question.msgId },
    JSON.stringify({ suggestions: values }), rows, 'none').suggestions
}

describe('回复候选的依据', () => {
  it('提及发过的单号或提交过的材料也需要本人原话作依据', () => {
    for (const text of ['我发你的快递单号是YT923456。', '我提交的材料是新版。']) {
      expect(groundedReply(text, [])).toBe(false)
      expect(groundedReply(text, [text])).toBe(true)
    }
  })

  it.each(['我明天提交材料。', '下午三点前发给你。', '我会按时交付。', '清单发你了。', '验收清单已提交。', '好的，我来负责。'])(
    '不替本人作出交付保证或宣称已完成 %s', text => expect(groundedReply(text, [])).toBe(false)
  )

  it.each(['我先确认一下。', '我先确认交付时间。', '我来核对一下提交要求。', '我看下最新版。', '我还没有提交。', '明天不一定发得出。', '需要几点前提交？',
    '我现在不能保证交付时间。', '要发给谁？', '能再发一次吗？', '能确认一下是否已经提交了吗？'])(
    '保留没有代作保证的确认、拒绝或澄清 %s', text => expect(groundedReply(text, [])).toBe(true)
  )

  it('不能拿同事的话、本人另一项任务或截断的文字给模型补依据', () => {
    const text = '我已经发给你了。'
    const own = { ...question, seq: 8, msgId: 'own', mine: true, addressed: false, text, replyTo: question.msgId }
    for (const row of [{ ...own, mine: false }, { ...own, replyTo: 'other' }, { ...own, truncated: true },
      { ...own, convId: 'single:other' }]) {
      expect(suggestions([text, '我核实一下。'], [question, row])).toEqual(['我核实一下。'])
    }
    expect(suggestions([text], [question, own])).toEqual([text])
  })

  it('过滤只换了句末标点的重复选项，保留第一句和不同语气的问题', () => {
    expect(suggestions(['收到。', ' 收到！ ', '需要哪个版本？'])).toEqual(['收到。', '需要哪个版本？'])
    expect(suggestions(['明天？', '明天。', '明天'])).toEqual(['明天？', '明天。'])
  })
})

describe('整理与回顾的事实一致性', () => {
  it.each([
    ['明天下午 3 点前不能发布。', '明天上午 3 点后可以发布。'],
    ['会议定在明天上午。', '会议定在今天上午。'],
    ['下周五前给答复。', '下周五后给答复。'],
    ['下午三点前给答复。', '下午三点前提交清单。'],
    ['差额为负 3.5 万元。', '差额为 3.5 万元。'],
    ['单价 35 美元。', '单价 35 欧元。'],
    ['备份要留 20 GB。', '备份要留 20 MB。'],
    ['工单还没通过审核。', '工单通过审核。'],
    ['可以确认，不能提交。', '不能确认，可以提交。'],
    ['能上线但不能发布。', '不能上线但能发布。'],
    ['预计周五交付。', '周五交付。'],
    ['按计划由张三负责。', '按计划由李四负责。']
  ])('拒绝擅自修改“%s”', (source, changed) => {
    expect(preservesDraft(source, changed)).toBe(false)
    expect(groundedRecap(changed, source)).toBe(false)
  })

  it('回顾中的时间和金额必须按原文顺序出现，可省略不相关的部分', () => {
    const source = '上午 9 点开会，下午 3 点联调，费用 20 万元。'
    expect(groundedRecap('下午 3 点联调。', source)).toBe(true)
    expect(groundedRecap('下午 9 点开会。', source)).toBe(false)
    expect(groundedRecap('上午 3 点开会，下午 9 点联调。', source)).toBe(false)
  })

  it.each([
    ['差额为负 3.5 万元。', '差额为 −3.5 万元。'],
    ['明早可能要开会。', '明天早上也许要开会。'],
    ['现在无法发布。', '目前不能发布。'],
    ['由张三负责，星期五前发三份。', '张三负责，周五之前发三份。']
  ])('保留同义整理“%s”', (source, changed) => {
    expect(preservesDraft(source, changed)).toBe(true)
    expect(groundedRecap(changed, source)).toBe(true)
  })

  it('回顾不能用第一人称认领别人的承诺，也不能把未通过写成通过', () => {
    const rows = [
      { ...question, addressed: false, text: '我来整理文件。' },
      { ...question, addressed: false, seq: 8, msgId: 'approval', text: '申请还没有通过审批。' }
    ]
    const raw = JSON.stringify({ points: [{ source: 1, text: '我来整理文件。' }, { source: 2, text: '申请通过审批。' }] })
    const result = taskAnswer({ task: 'recap', id: 'recap', convId }, raw, rows, 'none')
    expect(result.points.map(point => point.text)).toEqual(['林清「我来整理文件。」', '林清「申请还没有通过审批。」'])
    expect(result.points.map(point => point.source.msgId)).toEqual(['plan', 'approval'])
  })
})
