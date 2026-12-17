import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssistantEndpoint, AssistantRequest } from '../../shared/assistant'
import { AssistantService } from '../services/assistant'
import { AssistantContext } from '../services/assistant-context'
import { AssistantConfig } from './assistant-config'
import { verifyAssistantMemories } from './assistant-memories-selftest'
import { verifyAssistantHabits } from './assistant-habits-selftest'
import { verifyAssistantTodos } from './assistant-todos-selftest'
import { verifyAssistantWork } from './assistant-work-selftest'
import { verifyAssistantBrief } from './assistant-brief-selftest'
import { verifyAssistantStats } from './assistant-stats-selftest'
import { verifyAssistantSemanticFixes } from './assistant-semantic-fixes-selftest'
import { verifyAssistantQueryState } from './assistant-query-state-selftest'
import { verifyAssistantInbox } from './assistant-inbox-selftest'
import { verifyAssistantSemantic } from './assistant-semantic-selftest'
import { verifyAssistantFollowUp } from './assistant-follow-up-selftest'
import { mockSearchModel, verifyAssistantEmbeddingSpeed } from './assistant-embedding-speed-selftest'
import { verifyAssistantRetrieval } from './assistant-retrieval-selftest'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo, msgRowToView, textMetadata } from './msg-repo'

function verifyAddressEvidence(): void {
  const db = openMemoryDatabase()
  try {
    const convs = new ConvRepo(db), messages = new MsgRepo(db)
    const convId = convs.ensureGroup('team'), outside = convs.ensureGroup('elsewhere')
    const context = new AssistantContext(db, () => '周宁', 'local-member')
    const base = { convId, kind: 'text', status: 'sent', ts: Date.now() } as const
    const own = { ...base, isMine: true, senderId: 'local-member', content: '前一批的文字' }
    messages.insert({ ...own, id: 'origin' })
    messages.insert({ ...own, id: 'failed', status: 'failed' })
    messages.insert({ ...own, id: 'notice', kind: 'system' })
    messages.insert({ ...own, id: 'other', convId: outside })
    const question = { ...base, senderId: 'colleague', isMine: false, content: '@周宁 中午前能发吗？' }
    const mention = { start: 0, end: 3, memberId: 'local-member' }
    const bound = textMetadata(undefined, [mention])
    const namesake = textMetadata(undefined, [{ ...mention, memberId: 'another-member' }])
    messages.insert({ ...question, id: 'me', fileRef: bound })
    messages.insert({ ...question, id: 'other-person', fileRef: namesake })
    messages.insert({ ...question, id: 'typed' })
    messages.insert({ ...question, id: 'invalid', fileRef: 'old malformed metadata' })
    messages.insert({ ...question, id: 'all', content: '@所有人 需要吗？' })
    messages.insert({ ...question, id: 'forward', content: '@周宁 转发：能发吗？', fileRef: bound })
    const follow = { ...question, content: '清单发了吗？' }
    messages.insert({ ...follow, id: 'follow', replyTo: 'origin' })
    messages.insert({ ...follow, id: 'bad', replyTo: 'failed' })
    messages.insert({ ...follow, id: 'not-text', replyTo: 'notice' })
    messages.insert({ ...follow, id: 'cross', replyTo: 'other' })
    messages.insert({ ...question, id: 'reassigned', replyTo: 'origin', fileRef: namesake })
    const prefix = '@周宁 ' + '字'.repeat(1395)
    messages.insert({ ...question, id: 'limit', content: prefix + '？', fileRef: bound })
    messages.insert({ ...question, id: 'long', content: prefix + '？不用发了', fileRef: bound })
    messages.insert({ ...question, id: 'emoji', content: prefix + '🙂？', fileRef: bound })
    const ids = ['me', 'other-person', 'typed', 'invalid', 'all', 'forward', 'follow', 'bad', 'not-text', 'cross',
      'reassigned', 'limit', 'long', 'emoji']
    const read = () => context.conversation({ id: 'address-test', convId, task: 'recap' }, ids).rows
    const rows = read()
    assert.deepEqual(rows.map(r => r.msgId), ids)
    assert.deepEqual(rows.filter(r => r.addressed).map(r => r.msgId), ['me', 'follow', 'limit'])
    assert.deepEqual(rows.filter(r => r.orphanReply).map(r => r.msgId), ['bad', 'not-text', 'cross'])
    assert.deepEqual(rows.filter(r => r.truncated).map(r => r.msgId), ['long', 'emoji'])
    assert.equal(rows[rows.length - 1].text, prefix)
    assert.equal(rows[0].authorId, 'colleague')
    assert.equal(rows[0].directText?.trim(), '中午前能发吗？')
    assert.equal(rows[1].directText, undefined)
    assert.doesNotMatch(JSON.stringify(rows), /前一批的文字|mentionLinks|old malformed metadata/)
    context.assertCurrent(rows)
    db.prepare("UPDATE messages SET file_ref=? WHERE id='me'").run(namesake)
    assert.throws(() => context.assertCurrent(rows.filter(r => r.msgId === 'me')), /stale/)
    db.prepare("UPDATE messages SET sender_id='different-owner' WHERE id='typed'").run()
    assert.throws(() => context.assertCurrent(rows.filter(r => r.msgId === 'typed')), /stale/)
    messages.recall('origin')
    assert.throws(() => context.assertCurrent(rows.filter(r => r.msgId === 'follow')), /stale/)
    assert(read().find(r => r.msgId === 'follow')?.orphanReply)
  } finally {
    db.close()
  }
}

async function verifyProgress(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'pantry-progress-'))
  const db = openMemoryDatabase()
  try {
    const messages = new MsgRepo(db), convs = new ConvRepo(db)
    const convId = convs.ensureGroup('project'), peer = convs.ensureSingle('lin'), privateId = convs.ensureGroup('excluded')
    const context = new AssistantContext(db, () => '同名', 'self')
    const service = new AssistantService({
      config: new AssistantConfig(dir), database: () => db, adapterAddress: () => { throw new Error('unexpected network') },
      nameOf: () => '同名', selfName: () => '周宁', selfId: () => 'self', updated: () => {}, unread: () => {}
    })
    const chat: AssistantEndpoint = {
      protocol: 'chat', baseUrl: 'http://127.0.0.1', model: 'test', effort: 'default', adaptive: false
    }
    service.save({ revision: 0, enabled: true, chat, embedding: { ...chat, protocol: 'embedding' }, excluded: [privateId] })
    const ask = (text: string, scope?: string) => service.run(1, { id: 'progress', task: 'ask', text, convId: scope }, () => {})
    const msg = { convId, kind: 'text', isMine: false, status: 'sent', senderId: 'chen', ts: Date.now() } as const
    const bound = textMetadata(undefined, [{ start: 0, end: 3, memberId: 'self' }])
    messages.insert({ ...msg, id: 'q', content: '@周宁 你发一下验收清单好吗？', fileRef: bound })
    messages.insert({ ...msg, convId: privateId, id: 'private', content: '@周宁 请核对机密文件。', fileRef: bound })
    messages.insert({ ...msg, convId: peer, id: 'direct', content: '资料收到没', senderId: 'lin' })
    const own = { ...msg, isMine: true, senderId: 'self', replyTo: 'q', content: '十一点我发。' }
    messages.insert({ ...own, id: 'failed', status: 'failed' })
    const recap = { task: 'recap', convId, id: 'progress' } as const
    assert.equal(context.conversation(recap, ['q']).unreadCount, 1)
    const first = await ask('谁还在等我回复？')
    assert(first.ok && first.value.search === 'local')
    assert.deepEqual(first.value.points.map(p => p.source.msgId), ['direct', 'q'])
    messages.insert({ ...own, id: 'mine' })
    assert.equal(context.conversation(recap, ['q']).unreadCount, undefined)
    const pending = await ask('谁还在等我回复？')
    assert(pending.ok && pending.value.points.length === 1 && pending.value.points[0].source.msgId === 'direct')
    messages.insert({ ...msg, senderId: 'li', id: 'other', replyTo: 'mine', content: '我来发，你不用发了。' })
    const handoff = await ask('我答应过哪些事？', convId)
    assert(handoff.ok && handoff.value.points[0].progress === 'taken' && handoff.value.points[0].origin?.msgId === 'mine')
    assert.doesNotMatch(JSON.stringify(handoff), /机密|authorId|senderId|mentionLinks|directText/)
    const changes = await ask('哪些事已转交或取消？')
    assert(changes.ok && changes.value.points[0].source.msgId === 'other')
    assert.deepEqual(await ask('谁在等我回复？', privateId), { ok: false, error: 'excluded' })
    messages.recall('other')
    const after = await ask('我答应过哪些事？', convId)
    assert(after.ok && after.value.points[0].progress === 'promised')
    for (let i = 0; i < 100; i++) messages.insert({ ...msg, id: 'other' + i, content: '普通消息' })
    assert.equal(context.recentText(convId, []).length, 96)
    const bounded = await ask('我答应过哪些事？', convId)
    assert(bounded.ok && !bounded.value.points.length)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

function verifyLookupContext(): void {
  const db = openMemoryDatabase()
  try {
    const convs = new ConvRepo(db), messages = new MsgRepo(db)
    const convId = convs.ensureGroup('project'), other = convs.ensureGroup('other'), excluded = convs.ensureSingle('private')
    const context = new AssistantContext(db, () => '同名', 'self')
    const search = (text: string, scope?: string) =>
      context.search({ id: 'local', task: 'ask', text, convId: scope }, [excluded])
    const midnight = new Date().setHours(0, 0, 0, 0)
    const msg = { convId, kind: 'text', isMine: false, status: 'sent', senderId: 'peer', ts: midnight } as const
    messages.insert({ ...msg, id: 'prior', ts: midnight - 1, content: '上午十点前可以吗？' })
    messages.insert({ ...msg, id: 'hit', content: '请把验收清单发到群里' })
    messages.insert({ ...msg, id: 'private', convId: excluded, content: '验收清单' })
    messages.insert({ ...msg, id: 'unrelated', convId: other, content: '采购清单我已经发过了' })
    messages.insert({ ...msg, id: 'handoff', content: '我来发，你不用发了', replyTo: 'hit' })
    messages.insert({ ...msg, id: 'correction', content: '更正一下，改到下午三点' })
    messages.insert({ ...msg, id: 'outside', content: '其他话题' })
    // 将整段对话挤出最近 64 条，必须从全文命中回到原会话读取紧邻消息。
    for (let i = 0; i < 70; i++) messages.insert({ ...msg, id: 'noise' + i, convId: other, content: '别的群' })
    const question = '谁发过验收清单？'
    const { matches, candidates } = search(question)
    assert.deepEqual(matches.map(row => row.msgId), ['hit', 'prior', 'handoff', 'correction'])
    assert.deepEqual(candidates, matches)
    assert.equal(matches[2].replyTo, 'hit')
    assert.deepEqual(search('今天查找验收清单').matches.map(row => row.msgId), ['hit', 'handoff', 'correction'])
    const range: [number, number] = [midnight, midnight + 60_000]
    const tool = { id: 'tool', task: 'ask', text: question } as const
    const timed = context.search(tool, [excluded], day => { assert.deepEqual(day, range); return [] }, range)
    assert.deepEqual(timed.matches.map(row => row.msgId), ['hit', 'handoff', 'correction'])
    assert.deepEqual(context.completeMatches(tool, [], [timed.matches[0]], range).map(row => row.msgId),
      ['hit', 'handoff', 'correction'])
    assert.deepEqual(search('谁发过合同？'), { matches: [], candidates: [] })
    assert.deepEqual(search('什么是验收清单？'), { matches: [], candidates: [] })
    assert.deepEqual(search(question, excluded), { matches: [], candidates: [] })
    messages.insert({ ...msg, id: 'second', convId: other, senderId: 'other', content: '验收清单' })
    const both = search(question).matches
    assert(both.some(row => row.msgId === 'hit') && both.some(row => row.msgId === 'second'))
    assert.deepEqual(search(question, convId).candidates, candidates)
    const split = search('查找验收清单 采购').matches
    assert(split.some(row => row.msgId === 'hit') && split.some(row => row.msgId === 'unrelated'))
    messages.recall('handoff')
    assert.throws(() => context.assertCurrent(matches), /stale/)
    assert.deepEqual(search(question, convId).candidates.map(row => row.msgId), ['hit', 'prior', 'correction'])
    for (let i = 0; i < 24; i++) messages.insert({ ...msg, id: 'more' + i, content: '验收清单' })
    const many = search(question)
    assert.equal(many.matches.length, 14)
    assert.equal(many.candidates.length, 16)
    assert.equal(new Set(many.candidates.map(row => row.msgId)).size, 16)
    messages.insert({ ...msg, id: 'invoice', content: '验收清单_v2.xlsx' })
    messages.insert({ ...msg, id: 'other-sheet', convId: other, content: '采购清单_v2.xlsx' })
    assert(search('“验收清单_v2.xlsx”').candidates.every(row => row.convId === convId))
    assert(search('“验收清单_v2.xlsx”').matches.some(row => row.msgId === 'invoice'))
  } finally {
    db.close()
  }
}

/** 用真实 SQLite、主进程服务和回环模型验证请求边界，覆盖 Electron 内置 Node 运行时。 */
export async function verifyAssistant(): Promise<void> {
  verifyAssistantStats()
  verifyAssistantSemanticFixes()
  verifyAssistantQueryState()
  await verifyAssistantInbox()
  await verifyProgress()
  await verifyAssistantTodos()
  await verifyAssistantWork()
  await verifyAssistantBrief()
  await verifyAssistantSemantic()
  verifyAssistantFollowUp()
  await verifyAssistantEmbeddingSpeed()
  verifyAssistantRetrieval()
  await verifyAssistantMemories()
  await verifyAssistantHabits()
  verifyAddressEvidence()
  verifyLookupContext()
  const dir = mkdtempSync(join(tmpdir(), 'pantry-assistant-'))
  const db = openMemoryDatabase()
  const bodies: string[] = []
  const model = mockSearchModel('在哪儿？')
  let failEmbedding = false
  let streamAnswer = false
  let answer = '已确认 [1]'
  let beforeAnswer: (() => void) | undefined
  const server = createServer(async (req, res) => {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    res.setHeader('content-type', 'application/json')
    const turn = model.respond(body)
    if (turn) return res.end(turn)
    bodies.push(body)
    if (req.url === '/v1/embeddings') {
      if (failEmbedding) { res.writeHead(503).end(); return }
      const data = JSON.parse(body).input.map((_: string, index: number) => ({ index, embedding: [1, index] }))
      res.end(JSON.stringify({ data }))
    } else {
      beforeAnswer?.()
      if (streamAnswer) {
        res.setHeader('content-type', 'text/event-stream')
        for (const content of [answer.slice(0, 3), answer.slice(3)]) {
          res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: null }] }) + '\n\n')
        }
        res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
        return
      }
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: answer }, finish_reason: 'stop' }] }))
    }
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address !== 'string')
    const events: (number | null)[] = []
    const service = new AssistantService({
      config: new AssistantConfig(dir), database: () => db, adapterAddress: () => undefined,
      nameOf: () => '小林', selfId: () => 'self', selfName: () => '小周', updated: () => {}, unread: b => events.push(b.count)
    })
    const convs = new ConvRepo(db), messages = new MsgRepo(db)
    const convId = convs.ensureSingle('lin'), excluded = convs.ensureGroup('other')
    const msg = { convId, kind: 'text', isMine: false, status: 'sent', senderId: 'lin', ts: Date.now() } as const
    messages.insert({ ...msg, id: 'old', content: '会议室改在西楼' })
    messages.insert({ ...msg, id: 'excluded', convId: excluded, content: '验收 机密' })
    messages.insert({ ...msg, id: 'recalled', content: '验收 已撤回' })
    messages.recall('recalled')
    messages.insert({ ...msg, id: 'file', kind: 'file', content: '', fileRef: JSON.stringify({
      name: '验收清单.pdf', path: '/private/path', tableText: '不要分享'
    }) })
    const run = (request: Omit<AssistantRequest, 'id'>) => service.run(1, { id: 'test', ...request }, () => {})
    const ask = { task: 'ask', text: '今天谁发过验收清单？' } as const
    assert.deepEqual(await run(ask), { ok: false, error: 'disabled' })
    assert.equal(bodies.length, 0)
    const chat: AssistantEndpoint = {
      protocol: 'chat', baseUrl: 'http://127.0.0.1:' + address.port, model: 'test', effort: 'default', adaptive: false
    }
    service.save({ revision: 0, enabled: true, chat, embedding: { ...chat, protocol: 'embedding' }, excluded: [excluded], replyStyle: 'polite' })
    assert.deepEqual(await run({ ...ask, convId: excluded }), { ok: false, error: 'excluded' })
    messages.insert({ ...msg, id: 'fresh', content: '周五验收吗？' })
    const fresh = msgRowToView(messages.get('fresh')!)
    service.incoming(fresh)
    convs.incUnread(convId)
    service.markRead(convId, () => convs.markRead(convId, fresh.seq - 1))
    assert.deepEqual(events, [])
    service.markRead(convId, () => convs.markRead(convId, fresh.seq))
    assert.deepEqual(events, [1])
    answer = '{"points":[{"text":"确认验收时间","source":1}]}'
    const recap = await run({ task: 'recap', convId })
    assert(recap.ok && recap.value.unreadCount === 1 && recap.value.points[0].source.msgId === 'fresh')
    assert(!bodies[0].includes('西楼'))
    answer = '{"suggestions":["我确认一下"]}'
    beforeAnswer = () => service.invalidate(excluded)
    const reply = await run({ task: 'reply', convId, messageId: 'fresh' })
    beforeAnswer = undefined
    assert(reply.ok && reply.value.suggestions[0] === '我确认一下')
    assert.match(bodies[1], /礼貌周到/)
    answer = '可以参会'
    for (const text of ['帮我写一条今天开会的提醒', '你好', '1+1 等于几', '什么是斐波那契数列？']) {
      const count: number = bodies.length
      assert((await run({ task: 'ask', text })).ok)
      assert.equal(bodies.length, count + 1)
      assert(!bodies[count].includes('验收'))
    }
    beforeAnswer = () => service.invalidate(convId)
    const rewrite = await run({ task: 'rewrite', text: '可以参会', convId })
    assert(rewrite.ok && rewrite.value.text === '可以参会')
    assert.equal(bodies.filter(text => text.includes('礼貌周到')).length, 1)
    beforeAnswer = undefined
    messages.insert({ ...msg, id: 'request', content: '周五前请发验收清单' })
    messages.insert({ ...msg, id: 'another', convId: convs.ensureGroup('unrelated'), content: '另一群的消息：采购清单' })
    messages.insert({ ...msg, id: 'takeover', replyTo: 'request', content: '我来发，你不用发了' })
    messages.insert({ ...msg, id: 'change', content: '更正，时间改为周四' })
    answer = '已确认 [1]'
    failEmbedding = true
    const fallback = await run(ask)
    assert(fallback.ok && fallback.value.search === 'keyword' && service.view().embeddingOffline)
    failEmbedding = false
    const hybrid = await run(ask)
    assert(hybrid.ok && hybrid.value.search === 'hybrid' && !service.view().embeddingOffline)
    assert(hybrid.value.sources.some(s => s.text.includes('验收清单.pdf')))
    for (const { value } of [fallback, hybrid]) {
      assert.deepEqual(value.sources.slice(-3).map(s => s.msgId), ['request', 'takeover', 'change'])
    }
    const noHitCount = bodies.length
    const previousPlans = model.plans.length
    const missing = await run({ task: 'ask', text: '谁发过 zzqxy987654？' })
    assert(missing.ok && missing.value.search === 'local' && !missing.value.sources.length)
    assert.equal(bodies.length, noHitCount)
    assert.equal(model.plans.length, previousPlans + 2)
    answer = '周六 18:00 在西楼验收 [99]'
    streamAnswer = true
    const deltas: string[] = []
    const unverified = await service.run(1, { ...ask, id: 'unknown-source' }, chunk => deltas.push(chunk))
    assert(unverified.ok && unverified.value.sourceFallback?.length)
    assert(!unverified.value.text.includes('18:00'))
    assert(unverified.value.sourceFallback.every(n => unverified.value.sources[n - 1]?.convId === convId))
    assert.equal(deltas.length, 0)
    answer = '祝你今天工作顺利。'
    const general = await service.run(1, { task: 'ask', text: '帮我写一句祝福语', id: 'ordinary' }, chunk => deltas.push(chunk))
    assert(general.ok && general.value.text === answer)
    assert.equal(deltas.join(''), answer)
    streamAnswer = false
    answer = '周六 18:00 在西楼验收 [99]'
    const history = [{ role: 'user', content: ask.text }, { role: 'assistant', content: '验收清单 [1]' },
      { role: 'user', content: '那谁发的？' }, { role: 'assistant', content: '小林 [1]' }] as const
    const follow = await run({ task: 'ask', text: '那在哪儿？', history: [...history] })
    assert(follow.ok && follow.value.sourceFallback?.length && follow.value.sources.some(s => s.msgId === 'file'))
    const last = JSON.parse(bodies.at(-1)!).messages.at(-1).content
    assert.equal(JSON.parse(last).question, '那在哪儿？')
    // 切换话题后不能带回之前的来源。
    answer = '可在地图上查找。'
    const changed = await run({ task: 'ask', text: '在哪儿？', history: [
      ...history, { role: 'user', content: '什么是北极？' }, { role: 'assistant', content: '地球最北端。' }
    ] })
    assert(changed.ok && !changed.value.sources.length && changed.value.text === answer)
    answer = '已确认 [1]'
    model.verify(/机密|已撤回|private|不要分享|另一群的消息|西楼|清单\.pdf|周五验收吗|周五前请发|你不用发了|改为周四/)
    assert.doesNotMatch(bodies.join(''), /机密|已撤回|private|不要分享|另一群的消息/)
    beforeAnswer = () => { messages.recall('fresh') }
    assert.deepEqual(await run({ task: 'reply', convId, messageId: 'fresh' }), { ok: false, error: 'stale' })
    beforeAnswer = undefined
    const pending = run(ask)
    service.save({ revision: 1, enabled: false })
    assert.deepEqual(await pending, { ok: false, error: 'cancelled' })
    assert.deepEqual(events, [1, null])
    console.log('[db-selftest] PASS —— 助手未读、来源、排除、向量降级恢复、撤回和停用')
  } finally {
    server.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
