import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssistantBriefKind, AssistantEndpoint } from '../../shared/assistant'
import { AssistantService } from '../services/assistant'
import { AssistantConfig } from './assistant-config'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo, textMetadata } from './msg-repo'

export async function verifyAssistantBrief(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'pantry-brief-'))
  const db = openMemoryDatabase()
  const now = Date.now
  try {
    const noon = new Date().setHours(12, 0, 0, 0)
    Date.now = () => noon
    const today = new Date(noon).setHours(0, 0, 0, 0)
    const start = new Date(today)
    const yesterday = start.setDate(start.getDate() - 1)
    const messages = new MsgRepo(db), convs = new ConvRepo(db)
    const convId = convs.ensureGroup('project'), peer = convs.ensureSingle('lin')
    let network = 0
    const service = new AssistantService({
      config: new AssistantConfig(dir), database: () => db,
      adapterAddress: () => {
        network++
        throw new Error('unexpected network')
      },
      nameOf: () => '陈思远', selfId: () => 'self', selfName: () => '周宁',
      updated: () => {}, unread: () => {}
    })
    const chat: AssistantEndpoint = {
      protocol: 'chat', baseUrl: 'http://127.0.0.1', model: 'test', effort: 'default', adaptive: false
    }
    service.save({ revision: 0, enabled: true, chat, embedding: { ...chat, protocol: 'embedding' } })
    const todo = (msgId: string, action: 'add' | 'done' | 'cancelled' = 'add') => {
      const { conv_id, seq, ts } = messages.get(msgId)!
      service.todos({ action, source: { convId: conv_id, msgId, seq, ts } })
    }
    const past = '昨天有哪些事情还没处理？', follow = '今天有什么需要我跟进的？'
    const run = (text: string, scope?: string) => service.run(1, { id: 'brief', task: 'ask', text, convId: scope }, () => {})
    const ask = async (text: string, expected: Record<string, AssistantBriefKind>, scope?: string) => {
      const result = await run(text, scope)
      assert(result.ok)
      const { search, brief, sources } = result.value
      assert.equal(search, 'local')
      assert(brief)
      assert.doesNotMatch(JSON.stringify(result.value), /authorId|senderId|mentionLinks|directText|addressed|orphanReply|fingerprint/)
      assert.deepEqual(Object.fromEntries(brief.map(item => [item.source.msgId, item.kind])), expected)
      assert.equal(brief.length, Object.keys(expected).length)
      const refs = new Map(sources.map(source => [source.msgId, source]))
      assert.equal(refs.size, sources.length)
      for (const source of sources) {
        const row = messages.get(source.msgId)!
        assert.equal(row.status, 'sent')
        assert(!service.view().excluded.includes(source.convId) && (!scope || source.convId === scope))
        assert.deepEqual([source.convId, source.seq, source.ts, source.text], [row.conv_id, row.seq, row.ts, row.content])
      }
      for (const { source, latest } of brief) {
        assert.deepEqual(refs.get(source.msgId), source)
        if (latest) assert.deepEqual(refs.get(latest.source.msgId), latest.source)
      }
      return brief
    }

    await ask(follow, {})
    const msg = { convId, kind: 'text', status: 'sent', isMine: false, senderId: 'chen', ts: yesterday } as const
    const mine = { ...msg, senderId: 'self', isMine: true }
    const mention = (memberId: string) => textMetadata(undefined, [{ start: 0, end: 3, memberId }])
    const question = { ...msg, fileRef: mention('self') }
    messages.insert({ ...msg, ts: yesterday - 1, id: 'old', content: '资料放在文件柜里。' })
    todo('old')
    messages.insert({ ...question, ts: yesterday - 1, id: 'early', content: '@周宁 账号能登录吗？' })
    messages.insert({ ...question, id: 'open', content: '@周宁 可以确认培训地点吗？' })

    // 今天页刚读到的新会话在让出主线程时撤回了消息，不能把旧快照返回给窗口。
    const direct = { ...msg, convId: peer, senderId: 'lin', ts: today, content: '明天几点出发？' }
    messages.insert({ ...direct, id: 'race' })
    const pending = run(follow)
    messages.recall('race')
    service.invalidate(peer)
    assert.deepEqual(await pending, { ok: false, error: 'cancelled' })

    messages.insert({ ...mine, id: 'pledge', content: '我来核对访客名单。' })
    messages.insert({ ...question, id: 'print', content: '@周宁 能帮忙打印合同吗？' })
    messages.insert({ ...question, id: 'meeting', content: '@周宁 能安排会议吗？' })
    // 第一页末尾和下一页开头同毫秒，翻页不能漏掉最早的提问。
    for (let i = 0; i < 350; i++) messages.insert({ ...msg, id: 'noise' + i, content: '通知 ' + i })
    messages.insert({ ...question, ts: today - 1, id: 'order', content: '@周宁 能处理工单吗？' })

    // 跨过最近 96 条消息，昨天的提问仍以今天引用的进展为准。
    const current = { ...msg, ts: today }
    messages.insert({ ...current, senderId: 'li', id: 'take', replyTo: 'print', content: '我来接手，你不用跟了。' })
    messages.insert({ ...current, id: 'cancel', replyTo: 'meeting', content: '会议已取消。' })
    messages.insert({ ...mine, ts: today, id: 'finish', replyTo: 'order', content: '已完成。' })
    messages.insert({ ...current, fileRef: mention('li'), id: 'namesake', content: '@周宁 清单发了吗？' })
    messages.insert({ ...current, id: 'other', content: '十一点我发。' })
    messages.insert({ ...direct, id: 'direct' })
    messages.insert({ ...mine, convId: peer, ts: today, id: 'submitted', content: '材料已提交，等审批。' })
    messages.insert({ ...mine, ts: noon, id: 'send', content: '我下午发报价单。' })
    messages.insert({ ...mine, ts: noon + 1, id: 'future', content: '我来处理申请。' })
    const carry = { open: 'reply', pledge: 'promise' } as const
    const history = await ask(past, { ...carry, print: 'updated', meeting: 'updated', order: 'updated' })
    for (const [id, kind, update] of [['print', 'taken', 'take'], ['meeting', 'cancelled', 'cancel'], ['order', 'done', 'finish']]) {
      const latest = history.find(item => item.source.msgId === id)?.latest
      assert.deepEqual([latest?.kind, latest?.source.msgId], [kind, update])
    }
    const group = { ...carry, old: 'todo', send: 'promise' } as const
    const single = { direct: 'reply', submitted: 'waiting' } as const
    await ask(follow, { ...group, ...single })
    await ask(follow, group, convId)
    await ask(follow, single, peer)
    service.save({ revision: service.view().revision, excluded: [peer] })
    await ask(follow, group)
    assert.deepEqual(await run(follow, peer), { ok: false, error: 'excluded' })

    // 同一原话只列一次。明确结束只提示复核，不改手动状态。
    todo('open')
    const overlap = await run(follow)
    assert(overlap.ok)
    assert.equal(overlap.value.brief?.filter(item => item.source.msgId === 'open').length, 1)
    todo('open', 'done')
    todo('pledge')
    todo('pledge', 'cancelled')
    todo('order')
    const before = service.todos({ action: 'list' })
    assert.equal(before.find(t => t.source.msgId === 'order')?.status, 'pending')
    const review = await ask(follow, { old: 'todo', send: 'promise', order: 'review' })
    assert.equal(review.find(item => item.kind === 'review')?.latest?.source.msgId, 'finish')
    assert.deepEqual(service.todos({ action: 'list' }), before)
    messages.recall('take')
    messages.recall('send')
    service.invalidate(convId)
    messages.insert({ ...mine, ts: today, id: 'failed', replyTo: 'print', content: '已完成。', status: 'failed' })
    await ask(follow, { old: 'todo', order: 'review', print: 'reply' })
    assert.equal(network, 0)
    console.log('[db-selftest] PASS —— 本机工作简报、跨天跟进、手动状态、撤回与会话范围')
  } finally {
    Date.now = now
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
