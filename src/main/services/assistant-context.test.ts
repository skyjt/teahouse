import { describe, expect, it } from 'vitest'
import { assistantTerms, AssistantUnread, needsHistory } from './assistant-context'

describe('按需检索', () => {
  it('开放提问不凭“同事”捞取别的话题，保留明确查找和完整词组', () => {
    const terms = assistantTerms('群里说外部同事能登录了吗？')
    expect(terms).toContain('登录')
    expect(terms).not.toContain('同事')
    expect(terms).not.toContain('群里')
    expect(assistantTerms('新同事')).toContain('新同事')
    expect(assistantTerms('查找同事通知')).toContain('同事')
    expect(assistantTerms('同事')).toEqual(['同事'])
  })
  it.each(['你好', '1+1 等于几', '帮我写一段今天开会的通知', '请帮我翻译这条消息', 'Please draft a message for today',
    '什么是验收清单？', '请问什么叫消息队列？', 'What is a checklist?'])(
    '通用请求不检索聊天：%s', text => {
      expect(needsHistory({ id: '1', task: 'ask', text })).toBe(false)
    })
  it.each(['昨天有哪些事还没下文？', '谁发过验收清单？', '根据聊天记录帮我写一段反馈', '查找项目资料'])(
    '聊天问题可查本机记录：%s', text => {
      expect(needsHistory({ id: '1', task: 'ask', text })).toBe(true)
    })
  it.each(['今日谁发过验收清单？', '昨日谁发了验收清单？', '帮我查一下验收清单', '帮我查找验收清单'])(
    '查找动作和日期不参与匹配：%s', question => {
      expect(assistantTerms(question)).toEqual(['验收清单', '验收', '收清', '清单'])
    })
})

describe('未读范围', () => {
  const convId = 'single:peer'
  const incoming = { id: '1', isMine: false, kind: 'text', convId, status: 'sent' } as const
  it('只保留当前批次，对发件人、附件、无法重建的未读不虚报数量', () => {
    const counts: (number | null)[] = []
    const unread = new AssistantUnread(({ count }) => counts.push(count))
    unread.incoming({ ...incoming, isMine: true })
    unread.incoming({ ...incoming, kind: 'image' })
    unread.incoming(incoming)
    unread.freeze(convId, 1)
    unread.incoming({ ...incoming, id: '2' })
    expect(unread.ids(convId)).toEqual(['1'])
    unread.freeze(convId, 2)
    expect(unread.ids(convId)).toEqual([])
    unread.clear(convId)
    expect(unread.ids(convId)).toBeUndefined()
    expect(counts).toEqual([1, 0, null])
  })
  it('无法完整覆盖一批未读时回退到最近消息', () => {
    const unread = new AssistantUnread(() => {})
    for (let i = 0; i < 33; i++) unread.incoming({ ...incoming, id: String(i) })
    unread.freeze(convId, 33)
    expect(unread.ids(convId)).toEqual([])
  })
})
