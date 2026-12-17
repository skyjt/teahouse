import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssistantEndpoint } from '../../shared/assistant'
import { AssistantService } from '../services/assistant'
import { AssistantConfig } from './assistant-config'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo } from './msg-repo'

export async function verifyAssistantWork(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'pantry-work-'))
  const db = openMemoryDatabase()
  try {
    const messages = new MsgRepo(db), convs = new ConvRepo(db)
    const convId = convs.ensureGroup('project'), other = convs.ensureGroup('other')
    let network = 0
    const service = new AssistantService({
      config: new AssistantConfig(dir), database: () => db,
      adapterAddress: () => {
        network++
        throw new Error('unexpected network')
      },
      nameOf: id => id === 'chen' ? '陈思远' : '李明', selfId: () => 'self', selfName: () => '周宁',
      updated: () => {}, unread: () => {}
    })
    const chat: AssistantEndpoint = {
      protocol: 'chat', baseUrl: 'http://127.0.0.1', model: 'test', effort: 'default', adaptive: false
    }
    service.save({ revision: 0, enabled: true, chat, embedding: { ...chat, protocol: 'embedding' } })
    const named = '星河项目现在怎么样了？', general = '上次说的那个项目，现在怎么样了？'
    const run = (text: string, scope?: string) => service.run(1, { id: 'work', task: 'ask', text, convId: scope }, () => {})
    const ask = async (text: string, scope?: string) => {
      const result = await run(text, scope)
      assert(result.ok)
      assert.equal(result.value.search, 'local')
      const { work, sources } = result.value
      assert(work?.length)
      assert.doesNotMatch(JSON.stringify(result.value), /authorId|senderId|mentionLinks|directText/)
      const excluded = service.view().excluded
      assert(sources.every(s => !excluded.includes(s.convId) && (!scope || s.convId === scope)))
      for (const { events } of work) {
        assert(events.length)
        for (const { source } of events) {
          const row = messages.get(source.msgId)!
          assert.equal(row.status, 'sent')
          assert.equal(source.convId, events[0].source.convId)
          assert.deepEqual([source.convId, source.seq, source.ts, source.text], [row.conv_id, row.seq, row.ts, row.content])
        }
      }
      return work.map(thread => thread.events)
    }

    // 两个群谈到同名项目，同一群还穿插另一个项目。后续只引用上一条，不重复项目名。
    const day = 86_400_000, today = Date.now()
    const msg = { convId, kind: 'text', status: 'sent', isMine: false, senderId: 'chen', ts: today - 3 * day } as const
    messages.insert({ ...msg, id: 'plan', content: '星河项目周三下午两点联调。' })
    messages.insert({ ...msg, convId: other, id: 'other-plan', content: '星河项目周六上午十点评审。' })
    messages.insert({ ...msg, id: 'haitang', content: '海棠项目周四上午九点评审。' })
    messages.insert({ ...msg, id: 'move', replyTo: 'plan', ts: today - 2 * day, content: '改到周五下午三点，地点不变。' })
    const li = { ...msg, senderId: 'li', ts: today - day }
    messages.insert({ ...li, id: 'handoff', replyTo: 'move', content: '我来接手，你不用跟了。' })
    messages.insert({ ...li, id: 'submit', replyTo: 'handoff', content: '材料已经提交，等审批。' })
    const [scheduled] = await ask(named, convId)
    const { source } = scheduled[0]
    assert.equal(source.msgId, 'plan')
    service.todos({ action: 'add', source })
    const [manual] = service.todos({ action: 'done', source })
    messages.insert({ ...li, ts: today, id: 'back', replyTo: 'submit', content: '审批退回了，需要补材料。' })
    const both = await ask(named)
    assert.equal(both.length, 2)
    const events = both.find(rows => rows[0].source.msgId === 'plan')
    assert(events)
    assert.deepEqual(events.map(e => [e.source.msgId, e.kind]), [
      ['plan', 'scheduled'], ['move', 'rescheduled'], ['handoff', 'taken'], ['submit', 'submitted'], ['back', 'returned']
    ])
    assert.deepEqual(both.find(rows => rows[0].source.convId === other)?.map(e => e.source.msgId), ['other-plan'])
    assert.deepEqual((await ask(general)).find(rows => rows[0].source.msgId === 'plan'), events)
    assert.deepEqual(await ask(named, convId), [events])
    service.save({ revision: service.view().revision, excluded: [other] })
    assert.deepEqual(await ask(named), [events])
    assert.deepEqual(await run(named, other), { ok: false, error: 'excluded' })

    // 手动完成不随审批退回而重开，撤回验收结果后不能靠失败消息维持「已完成」。
    const [todo] = service.todos({ action: 'list' })
    assert.equal(todo.status, 'done')
    assert.equal(todo.updatedAt, manual.updatedAt)
    assert.deepEqual(todo.work?.events, events)
    const passed = { ...li, ts: today, replyTo: 'back', content: '验收通过了。' }
    messages.insert({ ...passed, id: 'pass' })
    const [finished] = await ask(named)
    assert.deepEqual(finished.slice(0, -1), events)
    const latest = finished[finished.length - 1]
    assert.equal(latest.source.msgId, 'pass')
    assert.equal(latest.kind, 'done')
    messages.recall('pass')
    service.invalidate(convId)
    messages.insert({ ...passed, id: 'failed', status: 'failed', isMine: true, senderId: 'self' })
    assert.deepEqual(await ask(named), [events])
    assert.deepEqual(service.todos({ action: 'list' })[0], todo)

    // 先在近期窗口外按标题查找，再从不含标题的最新引用回到同一条旧原话。
    for (let i = 0; i < 160; i++) messages.insert({ ...msg, ts: today, id: 'noise' + i, content: '晨光项目组通知 ' + i })
    const [old] = await ask('海棠项目现在怎么样了？', convId)
    assert.deepEqual(old.map(e => e.source.msgId), ['haitang'])
    messages.insert({ ...msg, ts: today, id: 'later', replyTo: 'haitang', content: '改到周一下午三点。' })
    const linked = (await ask(general, convId)).find(rows => rows.some(e => e.source.msgId === 'later'))
    assert.deepEqual(linked?.map(e => e.source.msgId), ['haitang', 'later'])
    assert.equal((await ask(general, convId)).length, 1)
    assert.deepEqual(service.todos({ action: 'list' })[0].work?.events, events)

    // 没有引用的同名取消通知，记为待办后仍可从旧标题中找到。不同会话、已撤回的中间消息不能串联。
    messages.insert({ ...msg, id: 'cancel', content: '星河项目已取消。' })
    messages.insert({ ...msg, id: 'orphan', content: '已完成。', replyTo: 'pass' })
    messages.insert({ ...msg, id: 'foreign', content: '已完成。', replyTo: 'other-plan' })
    const [cancelled] = await ask(named)
    assert.equal(cancelled.at(-1)?.kind, 'cancelled')
    assert.equal(cancelled.at(-1)?.source.msgId, 'cancel')
    assert.deepEqual(service.todos({ action: 'list' })[0].work?.events, cancelled)
    messages.recall('move')
    assert.deepEqual((await ask(named))[0].map(e => e.source.msgId), ['plan', 'cancel'])
    for (let i = 0; i < 14; i++) {
      messages.insert({ ...msg, id: 'deep' + i, replyTo: i ? 'deep' + (i - 1) : 'cancel', content: '等待审批。' })
    }
    const bounded = await run(named)
    assert(bounded.ok && bounded.value.work?.[0].incomplete)
    assert.equal(bounded.value.sources.length, 10)
    assert.equal(bounded.value.sources.at(-1)?.msgId, 'deep11')
    assert.equal(network, 0)
    console.log('[db-selftest] PASS —— 项目进展、跨天引用、范围隔离、撤回、待办与历史检索')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
