import { describe, expect, it } from 'vitest'
import type { AssistantTodo } from '../../shared/assistant'
import type { Evidence } from './assistant-context'
import { followUps } from './assistant-follow-ups'
import { sourceOf } from './assistant-progress'

const hour = 3_600_000
const now = new Date(2026, 0, 1, 10).getTime()
const mine = { mine: true, authorId: 'self', sender: '本人' }
const single = { convId: 'single:chen' }
function row(seq: number, text: string, patch: Partial<Evidence> = {}): Evidence {
  return {
    msgId: String(seq), seq, convId: 'group:work', ts: now - (10 - seq) * hour, kind: 'text',
    authorId: 'chen', sender: '陈晨', conversation: '项目组', mine: false, text, ...patch
  }
}
function todo(r: Evidence, status: AssistantTodo['status'] = 'pending'): AssistantTodo {
  return { source: sourceOf(r), status, updatedAt: now }
}
const question = row(1, '@周宁 能帮忙核对访客名单吗？', { addressed: true, directText: ' 能帮忙核对访客名单吗？' })
const promise = row(2, '我来核对访客名单。', { ...mine, replyTo: '1' })
const submitted = row(3, '材料已提交，等审批。', { ...mine, replyTo: '2' })
const approved = row(4, '审批通过了。', { replyTo: '3' })
const returned = row(4, '审批退回了，需要补材料。', { replyTo: '3' })

describe('主动跟进', () => {
  it('本人被直接提问后至少等半小时，保留原话，内部身份不跨 IPC', () => {
    const time = question.ts + hour / 2
    expect(followUps([question], [], time - 1)).toEqual([])
    expect(followUps([question], [], time)).toEqual([{ kind: 'reply', source: sourceOf(question) }])
    const ask = row(3, '今天的会议在哪开？', { ...single, addressed: true })
    expect(followUps([ask], [], now)).toEqual([{ kind: 'reply', source: sourceOf(ask) }])
  })

  it('普通群消息、身份不明、问候、消息失效、文件和未来消息均不提醒', () => {
    for (const patch of [
      { addressed: undefined }, { orphanReply: true }, { truncated: true }, { kind: 'file' }, { ts: now + 1 },
      { directText: '在吗？' }, { directText: ' @王涛 今天能处理吗？' }, mine
    ]) expect(followUps([{ ...question, ...patch }], [], now), JSON.stringify(patch)).toEqual([])
  })

  it('只要我已回应，就不再催答，包括自由文本或较晚的回复。对别条消息的引用仍各自独立', () => {
    for (const answer of [
      row(5, '收到。', mine), row(5, '三楼西侧会议室', mine), row(5, '三楼西侧会议室', { ...mine, replyTo: '1' })
    ]) expect(followUps([answer, question], [], now)).toEqual([])
    const other = row(4, '能看看名单吗？', { addressed: true })
    const response = row(5, '三楼会议室。', { ...mine, replyTo: '4' })
    expect(followUps([response, question, other], [], now)).toEqual([{ kind: 'reply', source: sourceOf(question) }])
  })

  it('同一人重复发送的问题只提示末条，同名的不同成员分别保留', () => {
    const second = { ...question, seq: 2, msgId: '2' }
    expect(followUps([second, question], [], now)).toEqual([{ kind: 'reply', source: sourceOf(second) }])
    expect(followUps([second, question], [todo(second)], now)).toEqual([])
    expect(followUps([{ ...second, authorId: 'another' }, question], [], now)).toHaveLength(2)
  })

  it('只提示本人明确的承诺，原问题和承诺归为一件，以承诺时刻起算', () => {
    const when = promise.ts + 2 * hour
    expect(followUps([promise, question], [], when - 1)).toEqual([])
    expect(followUps([promise, question], [], when)).toEqual([
      { kind: 'promise', source: sourceOf(promise), origin: sourceOf(question) }
    ])
    const midnight = new Date(2026, 0, 1).getTime()
    const standalone = row(6, '我来核对访客名单。', { ...mine, ts: midnight - 1 })
    expect(followUps([standalone], [], midnight)).toEqual([{ kind: 'promise', source: sourceOf(standalone) }])
    expect(followUps([row(6, '我来核对访客名单。'), row(7, '我来发。', mine)], [], now)).toEqual([])
  })

  it.each(['收到。', '下午两点之前给你答复。', '我先看看。', '我尽量发。', '如果通过我就发。'])(
    '「%s」不催交付', text => {
      expect(followUps([question, { ...promise, text }], [], now)).toEqual([])
    }
  )

  it('别人接手、取消、本人交付后停止催办', () => {
    for (const follow of [
      row(3, '我来接手，你不用跟了。', { replyTo: '2' }), row(3, '已取消。', { replyTo: '1' }),
      row(3, '已完成。', { ...mine, replyTo: '2' }), submitted
    ]) expect(followUps([promise, follow, question], [], now)).toEqual([])
  })

  it('私聊隔几小时才回了一句无明确对象的处理结果，宁可不催。其他具体项目不能据此解除提醒', () => {
    const own = row(1, '我来核对访客名单。', { ...mine, ...single })
    for (const change of [
      row(7, '我来接手。', single), row(7, '已取消。', single), row(7, '已完成。', { ...mine, ...single })
    ]) expect(followUps([change, own], [], now)).toEqual([])
    expect(followUps([own, row(7, '蓝桥项目已取消。', single)], [], now)).toHaveLength(1)
  })

  it('按本人明确等待的原话匹配审批结果，支持跨天和独立的同项目更新', () => {
    for (const [result, kind] of [[approved, 'approved'], [returned, 'returned']] as const) {
      expect(followUps([result, submitted, question, promise], [], now)).toEqual([
        { kind, source: sourceOf(result), origin: sourceOf(submitted) }
      ])
    }
    const pending = row(1, '星河项目还在审批中。', { ...mine, ts: now - 4 * 24 * hour })
    const update = row(4, '星河项目审批已通过。')
    expect(followUps([pending, update], [], now)).toEqual([
      { kind: 'approved', source: sourceOf(update), origin: sourceOf(pending) }
    ])
    expect(followUps([pending, { ...update, text: '蓝桥项目审批已通过。' }], [], now)).toEqual([])
    const direct = row(3, '账号还在审批中，通过后我通知你。', single)
    expect(followUps([direct, { ...approved, ...single }], [], now)).toHaveLength(1)
  })

  it('审批结果仅保留 48 小时，回复、转交或重新提交后不再提示', () => {
    const time = approved.ts + 48 * hour
    expect(followUps([submitted, approved], [], time)).toHaveLength(1)
    expect(followUps([submitted, approved], [], time + 1)).toEqual([])
    expect(followUps([submitted, approved, row(5, '知道了。', mine)], [], now)).toEqual([])
    const another = row(5, '材料已经重新提交。', { ...mine, replyTo: '4' })
    expect(followUps([submitted, returned, another], [], now)).toEqual([])
    expect(followUps([submitted, row(4, '我来接手。', { replyTo: '3' }), { ...approved, msgId: '6', seq: 6 }], [], now)).toEqual([])
  })

  it('不能借用普通完成、测试通过、其他人等待的结果或没有明确关联的通知', () => {
    for (const text of [
      '已完成。', '审批完成了。', '单元测试已通过。', '已提交。', '审批通过了吗？', '如果审批通过了再联系。',
      '预计审批通过。', '审批退回后再说。', '审批还没有通过。', '审批未通过。', '他说审批通过了。'
    ]) expect(followUps([submitted, { ...approved, text }], [], now), text).toEqual([])
    for (const patch of [
      { replyTo: undefined }, { convId: 'group:other' }, { truncated: true }, { orphanReply: true }, mine
    ]) expect(followUps([submitted, { ...approved, ...patch }], [], now)).toEqual([])
    expect(followUps([row(3, '材料还在审批中。'), approved], [], now)).toEqual([])
    const others = row(3, '部门采购还在审批中。')
    expect(followUps([others, approved], [todo(others)], now)).toEqual([])
    expect(followUps([{ ...submitted, text: '已提交，等客户回复。' }, approved], [], now)).toEqual([])
    expect(followUps([{ ...submitted, text: '审批单已提交，等客户回复。' }, approved], [], now)).toEqual([])
  })

  it('清单上的事项不再催答或催办，只有待处理的清单能继续提示明确的审批结果', () => {
    for (const status of ['pending', 'done', 'cancelled'] as const) {
      const saved = todo(question, status)
      expect(followUps([question], [saved], now)).toEqual([])
      expect(followUps([question, promise], [saved], now)).toEqual([])
      expect(followUps([promise], [{ ...saved, latest: sourceOf(promise) }], now)).toEqual([])
      expect(followUps([question, promise, submitted, approved], [saved], now)).toHaveLength(status === 'pending' ? 1 : 0)
    }
  })

  it('按时间和入库顺序列出不同事项，不修改原数组', () => {
    const other = row(5, '走哪条路线？', { addressed: true, ts: approved.ts })
    const inputs = [submitted, other, approved, promise, question]
    expect(followUps(inputs, [], now).map(r => r.source.msgId)).toEqual(['5', '4'])
    expect(inputs.map(r => r.msgId)).toEqual(['3', '5', '4', '2', '1'])
  })
})
