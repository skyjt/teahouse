import { describe, expect, it } from 'vitest'
import { briefQuery } from './assistant-brief-query'

const history = (question: string) => [
  { role: 'user' as const, content: question },
  { role: 'assistant' as const, content: '今天的工作简报' }
]

describe('工作简报问句', () => {
  it('识别今天的跟进、待办和简报入口', () => {
    for (const text of [
      '今天有什么需要我跟进的？', '今天的工作简报', '今天我该跟进什么？', '今天还有什么没做？',
      '今日待办', '我今天要处理哪些事情？', '帮我看看今天有哪些事需要跟进', '今天还有哪些需要我处理的事呢？',
      '请问，今天有哪些待办事项？', '  今天，我还有什么没做完？  ', '今天有没有需要我跟进的事？',
      'What should I follow up on today?', 'What do I need to follow up on today?'
    ]) expect(briefQuery(text), text).toBe('today')
  })

  it('识别昨天还没处理或没有下文的事情', () => {
    for (const text of [
      '昨天有哪些事情还没处理？', '昨天有哪些事还没下文？', '昨天还有哪些事没处理完？', '昨日未完事项',
      '昨天还有什么没完成的工作？', '请帮我查一下昨天哪些事还没有后续', '昨天的待办清单',
      '昨天还有什么没办完的？', '昨天有没有未完成的工作？', 'What was left unfinished yesterday?',
      'What was left unresolved yesterday?'
    ]) expect(briefQuery(text), text).toBe('yesterday')
  })

  it('切换日期和刷新只继承相邻的简报提问，不从上一次回答猜测', () => {
    const today = history('今日待办')
    const yesterday = [...today, ...history('那昨天呢？')]
    expect(briefQuery('那昨天呢？', today)).toBe('yesterday')
    expect(briefQuery('再看看', yesterday)).toBe('yesterday')
    expect(briefQuery('刷新一下', [...yesterday, ...history('再看看')])).toBe('yesterday')
    expect(briefQuery('那今天呢？', history('昨日未完事项'))).toBe('today')
    expect(briefQuery('今天我该跟进什么？', yesterday)).toBe('today')
    expect(briefQuery('What about yesterday?', today)).toBe('yesterday')
    expect(briefQuery('Refresh', yesterday)).toBe('yesterday')
    for (const text of ['那昨天呢？', '那今天呢？', '再看看', '刷新一下']) {
      expect(briefQuery(text), text).toBeUndefined()
      expect(briefQuery(text, [...today, ...history('谁还在等我回复？')]), text).toBeUndefined()
    }
  })

  it('保留原有盘点、指定范围、聊天查找、项目和写作请求', () => {
    for (const text of [
      '谁还在等我回复？', '我答应过哪些事？', '哪些事已转交或取消？', '还有什么要跟进的？',
      '今天小王有哪些事没做？', '今天我该跟进哪些合同？', '今天群里有什么需要我跟进的？',
      '昨天上午哪些事还没处理？', '上周五有哪些事没下文？', '今天和昨天的简报', '明天呢？',
      '今天聊了什么？', '昨天有哪些消息？', '昨天有哪些事？', '今天的天气简报', '昨天星河项目进度如何？',
      '翻译今天的工作简报', '帮我写今天的工作简报', '今日待办，按部门分组', '今天没做完',
      'What should I follow up on with Sam today?', ' '.repeat(100) + '今日待办'
    ]) expect(briefQuery(text, history('今日待办')), text).toBeUndefined()
  })
})
