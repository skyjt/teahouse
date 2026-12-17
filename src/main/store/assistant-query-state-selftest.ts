import assert from 'node:assert/strict'
import type { AssistantAnswer, AssistantRequest } from '../../shared/assistant'
import { localDay } from '../services/assistant-context'
import { AssistantQueryState, extractSource, historyQuery, singleDay } from '../services/assistant-query-state'
import { taskPrompt, validateTask } from '../services/assistant-tasks'

export function verifyAssistantQueryState(): void {
  const ask = (text: string, queryToken?: string): AssistantRequest => ({ id: 'query', task: 'ask', text, queryToken })
  const answer: AssistantAnswer = { text: '本机明细', search: 'local', inbox: true, sources: [], points: [], suggestions: [] }
  const first = '今天内网通上林晓给我发了几条消息？'
  const files = '其中有几个文件？', other = '那方越呢？', yesterday = '昨天呢？'
  const [start, end] = localDay('今天')!
  const prior = localDay('昨天')!
  const stats = { start, end, source: 'nwt', sender: '林晓', contacts: false } as const
  const state = new AssistantQueryState()
  const run = (text: string, token?: string) => state.begin(1, 'self', ask(text, token))
  const token = run(first).finish(answer, stats).queryToken
  assert(token)
  const req = validateTask(ask(files, token))
  assert.equal(req.queryToken, token)
  assert(!JSON.stringify(taskPrompt(req, [], '助手', '本人')).includes(token))
  for (const invalid of [123, null, 'x', token + '0', { source: 'all' }]) {
    assert.throws(() => validateTask({ ...req, queryToken: invalid }), /^Error: parameters$/)
  }
  assert.throws(() => validateTask({ ...req, task: 'rewrite', convId: 'single:p' }), /^Error: parameters$/)
  assert.throws(() => validateTask({ ...req, briefLookup: true }), /^Error: parameters$/)

  // 同一个标记不能在其他账号、窗口、会话中使用，也不接管完整的新问题。
  assert(!state.begin(1, 'other', req).inbox)
  assert(!state.begin(2, 'self', req).inbox)
  assert(!state.begin(1, 'self', { ...req, convId: 'single:p' }).inbox)
  for (const q of ['今天收到几条消息？', '昨天有几条群聊消息？', '帮我写封信', '查一下群里培训几点开始？']) {
    assert(!run(q, token).inbox, q)
  }
  const fileTurn = run(files, token)
  assert.deepEqual(fileTurn.inbox, { ...stats, kind: 'file' })
  const next = fileTurn.finish(answer, fileTurn.inbox).queryToken!
  assert(next && next !== token)
  assert(!run(other, token).inbox)
  const contactTurn = run(other, next)
  assert.deepEqual(contactTurn.inbox, { ...stats, kind: 'file', sender: '方越' })
  const switched = contactTurn.finish(answer, contactTurn.inbox).queryToken!
  const previous = run(yesterday, switched)
  assert.deepEqual(previous.inbox, { ...contactTurn.inbox, start: prior[0], end: prior[1], unreadTotal: false })
  const fourth = previous.finish(answer, previous.inbox).queryToken!
  assert.deepEqual(run('那飞秋呢？', fourth).inbox, { ...previous.inbox, source: 'ipmsg' })
  assert.deepEqual(run('图片呢？', fourth).inbox, { ...previous.inbox, kind: 'image' })
  assert.deepEqual(run('只看含“报价单”的', fourth).inbox, { ...previous.inbox, keyword: '报价单' })
  assert.deepEqual(run('所有人呢？', fourth).inbox, { ...previous.inbox, sender: undefined })
  assert(run('其中未读的呢？', fourth).inbox?.unread)
  assert(run('那原话呢？', fourth).unavailableBody)
  assert(run('谁发的？', fourth).inbox?.contacts)
  const minute = run(first).finish(answer, {
    ...stats, start: new Date(start).setHours(9, 15), end: new Date(start).setHours(9, 30)
  }).queryToken!
  const date = run('2024年2月29日呢？', minute).inbox!
  assert.equal(date.start, new Date(2024, 1, 29, 9, 15).getTime())
  assert.equal(date.end, new Date(2024, 1, 29, 9, 30).getTime())
  assert.equal(new Date(singleDay('上周五发的文件')![0]).getDay(), 5)
  assert.equal(singleDay('2025-02-29'), undefined)
  assert.equal(singleDay('昨天和今天'), undefined)
  state.clear(2)
  assert(run(files, fourth).inbox)
  state.clear(1)
  assert(!run(files, fourth).inbox)
  assert.equal(extractSource('茶话间和内网通'), undefined)
  assert.equal(extractSource('飞鸽/飞秋'), 'ipmsg')
  assert.equal(extractSource('所有渠道'), 'all')

  // 只有文本历史时，逐轮应用相邻用户问题，忽略助手回复中的额外姓名、日期和引用。
  const history = (text: string, ...past: string[]) => historyQuery({
    ...ask(text), history: past.flatMap(content => [
      { role: 'user', content }, { role: 'assistant', content: '前天林某在飞秋发的 [2]' }
    ])
  })
  const filter = history(yesterday, first, files, other).inbox!
  assert.deepEqual([filter.start, filter.end, filter.sender, filter.source, filter.kind], [...prior, '方越', 'nwt', 'file'])
  assert(!history(other, first, '什么是北极？').inbox)
  assert(history('原话呢？', first).unavailableBody)
  const training = '昨天产品运营群里提到的入职培训在哪里？'
  const who = '谁说的？', when = '是几点开始？'
  assert.deepEqual(history(when, training, who).search, { query: training, range: prior })
  assert(!history(when, training, '帮我翻译一段话').search)
  const search = { query: '入职培训', range: prior }
  const saved = run(training).finish(answer, undefined, search).queryToken!
  assert.deepEqual(run(who, saved).search, search)
  assert.deepEqual(run('今天呢？', saved).search, { query: search.query, range: [start, end] })
  state.clear()
  assert(!run(who, saved).search)
}
