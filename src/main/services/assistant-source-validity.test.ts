import { describe, expect, it } from 'vitest'
import type { Evidence } from './assistant-context'
import { applicableSources, sourceTopic, topicConflicts } from './assistant-source-validity'

function row(seq: number, text: string, fields: Partial<Evidence> = {}): Evidence {
  return {
    msgId: String(seq), convId: 'group:1', seq, text, ts: 1000 * seq, sender: '小林', authorId: 'lin',
    conversation: '联调组', kind: 'text', mine: false, ...fields
  }
}

const plan = row(1, '星河项目联调定在周四 15:00，在三楼会议室。')
const change = row(2, '更正，联调改到周五下午四点，地点不变。')
const ask = '群里说星河项目的联调定在几点？'
const old = '周四 15:00'
const check = (update: Evidence) => applicableSources(ask, old, [plan], [plan, update])

describe('引用时效', () => {
  it('改期后只让最新消息参与时间校验，不影响仍有效的地点', () => {
    const rows = [plan, change]
    expect(check(change)).toEqual([])
    expect(applicableSources(ask, '周五 16:00', rows, rows)).toEqual([change])
    expect(applicableSources(ask, '三楼会议室', [plan], rows)).toEqual([plan])
    expect(check(row(2, '更正，地点改到二楼。'))).toEqual([plan])
  })

  it('原定时间可作历史对照，问最新时间或说明期限时仍需新依据', () => {
    const rows = [plan, change]
    expect(applicableSources(ask, '原定周四', [plan], rows)).toEqual([plan])
    expect(applicableSources('群里之前说联调定在几点？', old, [plan], rows)).toEqual([plan])
    expect(applicableSources('之前的联调现在定在几点？', old, [plan], rows)).toEqual([])
    expect(applicableSources(ask, '周四 15:00 之前', [plan], rows)).toEqual([])
  })

  it.each(['更正一下，改到周五。', '更正，时间是周五。', '上一条作废。', '联调已取消。', '星河项目延期。'])('同一人的明确更正 %s', text => {
    expect(check(row(2, text))).toEqual([])
  })

  it('只沿明确引用链追踪，直接回复更正可来自另一位同事', () => {
    const other = row(2, '接口联调定在周三。')
    const reply = row(3, '收到', { replyTo: '1' })
    const correction = row(4, '已取消', { replyTo: '3', authorId: 'chen' })
    const rows = [plan, other, reply, correction]
    expect(applicableSources(ask, old, [plan, other], rows)).toEqual([other])
    expect(check(row(2, '联调改到周五', { replyTo: 'outside' }))).toEqual([plan])
  })

  it.each(['联调改到周五吗？', '建议联调改到周五。', '如果联调取消，我再通知你。', '联调还没取消。',
    '联调定在周五。', '评审改到周五。', '星河项目培训改到周五。', '星海项目联调改到周五。'
  ])('不同事项、未定提议和普通后话不覆盖原消息 %s', text => {
    expect(check(row(2, text))).toEqual([plan])
  })

  it('不凭相同显示名、跨群引用、缺失或截断的原话、检索结果相邻推断改期', () => {
    for (const fields of [{ authorId: 'another' }, { convId: 'group:2', replyTo: '1' },
      { truncated: true }, { orphanReply: true }, { authorId: undefined }]) {
      expect(check({ ...change, ...fields })).toEqual([plan])
    }
    expect(check(row(4, '改到周五。'))).toEqual([plan])
    expect(check(row(2, '海棠项目联调改到周五。', { replyTo: '1' }))).toEqual([plan])
  })

  it('多个联调未指明哪一项，不能一律覆盖', () => {
    const plans = [plan, row(2, '海棠项目联调定在周三。')]
    const rows = [...plans, row(3, '联调改到周五。')]
    expect(applicableSources('群里说联调何时进行？', old, plans, rows)).toEqual(plans)
  })

  it('同一人的两场联调按具体对象区分，收到消息的人不会变成原通知人', () => {
    const payment = row(1, '支付联调定在周四 15:00。')
    const stock = row(2, '库存联调定在周三。')
    const update = row(3, '库存联调改到周五。')
    const known = (rows: Evidence[]) => applicableSources('群里的联调时间？', old, [payment], rows)
    expect(known([payment, update])).toEqual([payment])
    expect(known([payment, stock, update])).toEqual([payment])
    const reply = row(2, '收到。', { replyTo: '1', authorId: 'other' })
    expect(known([payment, reply, row(3, '联调改到周五。', { authorId: 'other' })])).toEqual([payment])
    expect(known([payment, reply, row(3, '支付联调改到周五。')])).toEqual([])
  })
})

describe('引用范围', () => {
  it('去掉提问前缀，保留完整项目名及不同环境的常见称呼', () => {
    const asked = sourceTopic('群里通知的星桥项目正式发布在几点？')
    expect(asked.project).toBe('星桥项目')
    expect(topicConflicts(asked, sourceTopic('星桥项目生产环境'))).toBe(false)
    expect(topicConflicts(asked, sourceTopic('星桥项目测试服'))).toBe(true)
    expect(topicConflicts(asked, sourceTopic('预发布环境'))).toBe(true)
    expect(topicConflicts(asked, sourceTopic('大星桥项目'))).toBe(true)
    expect(topicConflicts(asked, sourceTopic('测试进度'))).toBe(false)
  })

  it('问题或结论点名正式环境时，不能借测试环境的时间，反之亦然', () => {
    const test = row(1, '测试环境周五下午发布。')
    const production = row(2, '生产环境周五晚上上线。')
    const rows = [test, production]
    expect(applicableSources('群里正式发布是什么时候？', '周五下午', rows, rows)).toEqual([production])
    expect(applicableSources('群里的发布安排', '测试环境周五下午', rows, rows)).toEqual([test])
    expect(applicableSources('正式环境几点上线？', '测试环境周五下午', [test], rows)).toEqual([])
    expect(applicableSources('测试环境和正式环境的时间？', '正式环境周五晚上', rows, rows)).toEqual([production])
  })

  it('区分同名后缀的项目，短答从同会话的引用中继承范围', () => {
    const other = row(2, '大星河项目联调时间？')
    const reply = row(3, '周四 15:00', { replyTo: '2' })
    const rows = [plan, other, reply]
    expect(applicableSources(ask, old, rows, rows)).toEqual([plan])
    expect(applicableSources('群里怎么安排？', '大星河项目周四', rows, rows)).toEqual([other, reply])
    const test = row(1, '测试环境何时上线？')
    const update = row(2, '改到周四', { replyTo: '1' })
    expect(applicableSources('群里正式环境何时上线？', '周四', [update], [test, update])).toEqual([])
  })

  it('不把另一个环境的更正套到原发布上', () => {
    const source = row(1, '正式环境周四发布。')
    const update = row(2, '测试环境发布改到周五。', { replyTo: '1' })
    expect(applicableSources('正式环境何时发布？', '周四', [source], [source, update])).toEqual([source])
  })
})
