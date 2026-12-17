import { describe, expect, it } from 'vitest'
import type { AssistantContext, Evidence } from './assistant-context'
import { todoWorkThreads, workAnswer, workQuery } from './assistant-work'

function row(seq: number, text: string, reply?: number, other: Partial<Evidence> = {}): Evidence {
  return {
    seq, text, msgId: String(seq), convId: 'group:a', ts: seq * 1000, conversation: '验收组',
    sender: '小林', authorId: 'lin', mine: false, kind: 'text', replyTo: reply ? String(reply) : undefined, ...other
  }
}

function context(roots: Evidence[], replies: Evidence[] = []) {
  return {
    recentWork: () => roots, indexedWork: () => roots, workReplies: () => ({ rows: replies, incomplete: false })
  } as unknown as AssistantContext
}
const plan = row(1, '星河项目周三下午三点联调。')
const ask = (db: AssistantContext, subject = '星河项目') => workAnswer({ subject }, db, undefined, [], []).work!
const history = (question: string) => [
  { role: 'user' as const, content: question },
  { role: 'assistant' as const, content: '星海项目的进展' }
]

describe('工作记忆查询范围', () => {
  it('区分多个项目、具体名称与追问，只从相邻用户问题继承事项', () => {
    for (const text of ['最近有哪些项目进展？', '上次说的那个项目，现在怎么样了？', 'Recent project updates?']) {
      expect(workQuery(text)).toEqual({ subject: '' })
    }
    const named = '星河项目现在怎么样了？'
    for (const text of [named, '看看星河项目的进展', '星河项目进展如何？', '「星河项目」最新进展']) {
      expect(workQuery(text), text).toEqual({ subject: '星河项目' })
    }
    expect(workQuery('验收清单进展如何？')).toEqual({ subject: '验收清单' })
    for (const text of ['后来呢？', '这个项目现在怎么样了？', '那现在怎么样了？']) {
      expect(workQuery(text, history(named))).toEqual({ subject: '星河项目' })
    }
    expect(workQuery('后来呢？', [...history(named), ...history('天气怎么样？')])).toBeUndefined()
  })
  it('保留普通问答、日期、写作和原有盘点', () => {
    for (const text of ['你怎么样了？', '北京天气怎么样？', '这道菜怎么样？', '昨天项目进展如何？',
      '今日星河项目进展如何？', '上周星河项目有什么进展？', '项目组群里星河项目进度如何？',
      '帮我写项目进展', '翻译项目进展', '我答应过哪些事？', '谁接手了？', '后来呢？']) {
      expect(workQuery(text), text).toBeUndefined()
    }
  })
})

describe('原话关联', () => {
  it('未引用的同名更新在问答和待办一致，不把无关单句当作更新', () => {
    const rows = [plan, row(2, '改到周六上午。'), row(3, '星河项目已取消。'), row(4, '验收通过了。')]
    const db = context(rows)
    expect(ask(db)[0].events.map(event => event.kind)).toEqual(['scheduled', 'cancelled'])
    expect(todoWorkThreads(db, [plan], rows)).toEqual(ask(db))
    expect(todoWorkThreads(db, [plan], [rows[3]])).toEqual(ask(db))
  })
  it('仅同一项排期互相矛盾时提示分歧，明确改期可消除分歧', () => {
    const rows = [plan, row(2, '星河项目星期三15:00联调。'), row(3, '星河项目周四评审。'), row(4, '星河项目周五联调。')]
    const result = ask(context(rows, [row(5, '改到周一下午。', 4)]))
    expect(result.map(t => t.events.map(e => e.kind))).toEqual([
      ['scheduled', 'scheduled', 'conflict', 'rescheduled'], ['scheduled']
    ])
  })
  it('同名接手人必须核对身份，不能用其他人的省略主语答复结案', () => {
    const result = ask(context([plan], [row(2, '交给我吧。', 1), row(3, '已完成。', 2, { authorId: 'other' }),
      row(4, '已完成。', 2)]))
    expect(result[0].events.map(e => e.kind)).toEqual(['scheduled', 'taken', 'conflict', 'done'])
  })
  it('同一会话不同项目、孤立或跨会话引用、其他提及不能混入进展', () => {
    const roots = [plan, row(2, '大星河项目已取消。'), row(3, '星河项目已完成。', undefined, { orphanReply: true }),
      row(4, '星河项目和海棠项目周五联调。'), row(5, '@同事 星河项目已提交。')]
    const db = context(roots, [row(6, '海棠项目已取消。', 1), row(7, '已取消。', 1, { convId: 'group:b' }),
      row(8, '已完成。', 1, { truncated: true }), row(9, '我来接手。', 6), row(10, '@其他人 我来接手。', 1)])
    expect(ask(db).map(t => t.events.map(e => e.source.msgId))).toEqual([['1']])
  })
  it('限制历史长度，保留起点和最近原话，去掉内部身份数据', () => {
    const db = context([plan], Array.from({ length: 14 }, (_, i) => row(i + 2, '材料已经提交。', 1)))
    const [thread] = ask(db)
    expect(thread.incomplete).toBe(true)
    expect(thread.events).toHaveLength(10)
    expect(thread.events[0].source.msgId).toBe('1')
    expect(thread.events.at(-1)?.source.msgId).toBe('15')
    expect(JSON.stringify(thread)).not.toContain('authorId')
  })
})
