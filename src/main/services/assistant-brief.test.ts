import { describe, expect, it } from 'vitest'
import type { AssistantTodo } from '../../shared/assistant'
import { briefDates, briefItems } from './assistant-brief'
import type { Evidence } from './assistant-context'
import { sourceOf } from './assistant-progress'

const dates = briefDates(new Date(2026, 0, 1, 11).getTime())
const { today } = dates
function row(seq: number, text: string, overrides: Partial<Evidence> = {}): Evidence {
  return {
    seq, msgId: String(seq), ts: today + seq * 1000, text, kind: 'text', conversation: '项目组',
    sender: '陈思远', convId: 'group:demo', authorId: 'chen', mine: false, ...overrides
  }
}
const mine = { mine: true, sender: '本人', authorId: 'me' }
const yesterday = row(1, '能发验收清单吗？', { addressed: true, ts: today - 2000 })
const promised = row(2, '我来发。', { ...mine, replyTo: '1' })
const task = (r: Evidence): AssistantTodo => ({ source: sourceOf(r), status: 'pending', updatedAt: today })
const ask = (rows: Evidence[], todos: AssistantTodo[] = [], day: 'today' | 'yesterday' = 'today') =>
  briefItems(day, dates, rows, todos, false)

describe('工作简报归并', () => {
  it('按本地自然日取昨天和今天，支持跨年', () => {
    expect(new Date(dates.start)).toEqual(new Date(2025, 11, 31))
    expect(new Date(today)).toEqual(new Date(2026, 0, 1))
  })
  it('昨天的提问今天答应，只有一件。手动关闭任一来源都不再次建议', () => {
    const rows = [promised, yesterday]
    for (const day of ['yesterday', 'today'] as const) {
      const result = ask(rows, [], day)
      expect(result).toMatchObject([{ kind: 'promise', source: { msgId: '1' }, latest: { kind: 'promised' } }])
      for (const source of rows) {
        expect(ask(rows, [{ ...task(source), status: 'done' }], day)).toEqual([])
        expect(ask(rows, [{ ...task(source), status: 'cancelled' }], day)).toEqual([])
      }
    }
  })
  it('今天引用旧待办接下工作，只保留原书签和今天的承诺', () => {
    const old = task({ ...yesterday, ts: dates.start - 100 })
    const todo: AssistantTodo = { ...old, latest: sourceOf(promised), progress: 'promised' }
    const result = ask([promised], [todo])
    expect(result).toEqual([{ kind: 'promise', source: old.source, latest: { source: sourceOf(promised), kind: 'promised' } }])
    expect(ask([promised], [todo], 'yesterday')).toEqual([])
  })
  it('确认收到不算承诺。省略回复跨过缺失记录不能据此解除待答', () => {
    const ack = row(2, '收到。', mine)
    expect(ask([yesterday, ack])).toEqual([])
    expect(ask([yesterday, ack], [task(yesterday)])[0].kind).toBe('todo')
    expect(briefItems('today', dates, [yesterday, ack], [], true)[0].kind).toBe('reply')
    expect(briefItems('today', dates, [{ ...yesterday, ts: today }, ack], [], true)).toEqual([])
    expect(ask([yesterday, promised, row(3, '收到。', { ...mine, replyTo: '2' })]))
      .toMatchObject([{ kind: 'promise', latest: { kind: 'promised' } }])
  })
  it('本人提交后等反馈，审批退回提示复核。手动完成不被退回重开', () => {
    const submit = row(3, '材料已提交，等审批。', { ...mine, replyTo: '2' })
    const back = row(4, '审批退回了，需要补材料。', { replyTo: '3' })
    const rows = [yesterday, promised, submit]
    expect(ask(rows)).toMatchObject([{ kind: 'waiting', latest: { kind: 'submitted' } }])
    expect(ask([{ ...submit, text: '已提交，不用等审批。' }])).toEqual([])
    expect(ask([...rows, back])).toMatchObject([{ kind: 'review', latest: { kind: 'returned' } }])
    expect(ask([...rows, back], [{ ...task(yesterday), status: 'done' }])).toEqual([])
    expect(ask([...rows, row(4, '审批通过了。', { replyTo: '3' })])).toEqual([])
  })
  it('别人接手和取消后不再催办。保留手动待办复核，昨日单列今日更新', () => {
    const take = row(3, '我来接手。', { replyTo: '2', authorId: 'other' })
    const rows = [yesterday, promised, take]
    expect(ask(rows)).toEqual([])
    expect(ask(rows, [], 'yesterday')).toMatchObject([{ kind: 'updated', latest: { kind: 'taken' } }])
    expect(ask(rows, [task(yesterday)])).toMatchObject([{ kind: 'review', latest: { kind: 'taken' } }])
    expect(ask([yesterday, row(2, '已取消。', { replyTo: '1', ts: today - 100 })], [], 'yesterday')).toEqual([])
  })
  it('对方明确告知等待审批才进入反馈组，其他群员间的对话、断链及截断内容不能派给我', () => {
    const pending = row(1, '账号还在审批中，通过后我通知你。')
    expect(ask([pending, { ...promised, orphanReply: true }, { ...yesterday, truncated: true }])).toEqual([])
    expect(ask([{ ...pending, convId: 'single:chen' }])).toMatchObject([{ kind: 'waiting' }])
    expect(ask([yesterday, row(2, '@他人 我来接手。', { replyTo: '1' })])).toMatchObject([{ kind: 'reply' }])
  })
  it('已存项目接收同名进展，不混入其他群的同名记录', () => {
    const source = row(1, '星河项目周三联调。', { ts: today - 1 })
    const change = row(2, '星河项目改到周五。')
    const other = row(3, '星河项目已取消。', { convId: 'group:other' })
    expect(ask([source, change, other], [task(source)])).toMatchObject([
      { kind: 'todo', source: { msgId: '1' }, latest: { kind: 'rescheduled', source: { msgId: '2' } } }
    ])
  })
})
