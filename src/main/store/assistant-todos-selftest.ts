import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssistantEndpoint } from '../../shared/assistant'
import { AssistantService } from '../services/assistant'
import { AssistantConfig } from './assistant-config'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo, msgRowToView, textMetadata } from './msg-repo'

export async function verifyAssistantTodos(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'pantry-todos-'))
  const db = openMemoryDatabase()
  try {
    const messages = new MsgRepo(db), convs = new ConvRepo(db)
    const convId = convs.ensureGroup('project'), peer = convs.ensureSingle('lin')
    let network = 0, available = true, temporary = false
    const open = (id = 'self') => new AssistantService({
      config: new AssistantConfig(dir), database: () => available ? db : null,
      adapterAddress: () => {
        network++
        throw new Error('unexpected network')
      },
      nameOf: () => '陈思远', selfName: () => '周宁', selfId: () => id, temporaryStorage: () => temporary,
      updated: () => {}, unread: () => {}
    })
    let service = open()
    const list = () => service.todos({ action: 'list' })
    const ref = (msgId: string) => {
      const { conv_id, seq, ts } = messages.get(msgId)!
      return { convId: conv_id, msgId, seq, ts }
    }
    const msg = { convId, kind: 'text', status: 'sent', senderId: 'chen', isMine: false, ts: Date.now() } as const
    const question = {
      ...msg, id: 'original', content: '@周宁 你发一下验收清单好吗？',
      fileRef: textMetadata(undefined, [{ start: 0, end: 3, memberId: 'self' }])
    }
    messages.insert(question)
    const source = ref(question.id)
    const add = { action: 'add', source }
    assert.throws(list, /disabled/)
    assert.throws(() => service.todos(add), /disabled/)
    const chat: AssistantEndpoint = {
      protocol: 'chat', baseUrl: 'http://127.0.0.1', model: 'test', effort: 'default', adaptive: false
    }
    service.save({ revision: 0, enabled: true, chat, hints: false })
    const own = { ...msg, isMine: true, senderId: 'self', replyTo: question.id, content: '十一点我发。' }
    messages.insert({ ...own, id: 'failed', status: 'failed' })
    messages.insert({ ...msg, id: 'file', kind: 'file', content: '', fileRef: '{"name":"验收清单.pdf"}' })
    for (const request of [null, { action: 'add' }, { action: 'edit', source }, { action: 'done', source: { ...source, seq: NaN } }]) {
      assert.throws(() => service.todos(request), /parameters/)
    }
    for (const invalid of [ref('failed'), ref('file'), { ...source, convId: peer },
      { ...source, seq: source.seq + 1 }, { ...source, ts: source.ts + 1 }]) {
      assert.throws(() => service.todos({ action: 'add', source: invalid }), /stale/)
    }

    // 两个入口引用同一条原话。显示信息从聊天库取，不能采用渲染层传入的正文或姓名。
    const ask = () => service.run(1, { id: 'check', task: 'ask', text: '谁还在等我回复？' }, () => {})
    const waiting = await ask()
    assert(waiting.ok && waiting.value.search === 'local')
    const original = waiting.value.points[0].source
    assert.deepEqual(list(), [])
    const added = service.todos({ action: 'add', source: { ...original, text: '伪造内容', sender: '伪造姓名' } })
    assert.deepEqual(added[0].source, { ...source, text: question.content, sender: '陈思远' })
    assert.equal(added[0].status, 'pending')
    assert.equal(added[0].progress, 'waiting')
    assert(added[0].updatedAt > 0)
    assert.deepEqual(service.todos(add), added)
    assert.throws(() => service.todos({ action: 'done', source: { ...source, ts: source.ts + 1 } }), /stale/)
    messages.insert({ ...own, id: 'promise' })
    const promised = list()[0]
    assert.equal(promised.progress, 'promised')
    assert.equal(promised.latest?.msgId, 'promise')
    assert.equal(promised.status, 'pending')
    const done = service.todos({ action: 'done', source })[0]
    assert.equal(done.status, 'done')
    messages.insert({ ...msg, id: 'handoff', senderId: 'li', replyTo: 'promise', content: '我来发，你不用发了。' })
    const [taken] = list()
    assert.equal(taken.progress, 'taken')
    assert.equal(taken.latest?.msgId, 'handoff')
    assert.equal(taken.status, 'done')
    assert.equal(taken.updatedAt, done.updatedAt)
    assert.deepEqual(taken.source, original)
    assert.deepEqual(service.todos(add), [taken])
    assert.doesNotMatch(JSON.stringify(taken), /authorId|senderId|mentionLinks|directText/)

    // 重启、停用和切换身份均不重置手动状态。存储只保留引用，不复制聊天正文。
    const file = join(dir, 'assistant-todos-' + createHash('sha256').update('self').digest('hex') + '.json')
    const saved = readFileSync(file, 'utf8')
    temporary = true
    assert.throws(list, /temporary/)
    assert.throws(() => service.todos({ action: 'pending', source }), /temporary/)
    service.forgetReferences(convId)
    assert.equal(readFileSync(file, 'utf8'), saved)
    temporary = false
    assert.match(saved, /original/)
    assert.doesNotMatch(saved, /验收清单|十一点|不用发了|伪造|陈思远|周宁|mentionLinks/)
    service = open('other')
    assert.deepEqual(list(), [])
    assert.equal(service.todos(add)[0].status, 'pending')
    service = open()
    available = false
    assert.throws(list, /unavailable/)
    available = true
    assert.deepEqual(list(), [taken])
    service.save({ revision: service.view().revision, enabled: false })
    assert.throws(list, /disabled/)
    assert.throws(() => service.todos({ action: 'pending', source }), /disabled/)
    service.save({ revision: service.view().revision, enabled: true })
    assert.deepEqual(list(), [taken])
    assert.equal(service.todos({ action: 'pending', source })[0].status, 'pending')
    assert.equal(service.todos({ action: 'cancelled', source })[0].status, 'cancelled')
    assert.equal(service.todos(add)[0].status, 'cancelled')

    // 撤回后续证据回退到本人承诺，撤回原话只移除对应待办，保留同名事项。
    messages.recall('handoff')
    service.invalidate(convId)
    const [previous] = list()
    assert.equal(previous.progress, 'promised')
    assert.equal(previous.latest?.msgId, 'promise')
    assert.equal(previous.status, 'cancelled')
    messages.insert({ ...question, id: 'second' })
    assert.equal(service.todos({ action: 'add', source: ref('second') }).length, 2)
    messages.recall(question.id)
    service.invalidate(convId)
    assert.deepEqual(list().map(t => t.source.msgId), ['second'])
    assert.throws(() => service.todos(add), /stale/)
    assert.doesNotMatch(readFileSync(file, 'utf8'), /original/)

    // 只收藏较晚的问题，仍要检查之前未记录的疑问，不能把「收到」误配给最近一条。
    const otherChat = convs.ensureSingle('xiao')
    messages.insert({ ...msg, id: 'early', convId: otherChat, content: '今晚能发清单吗？' })
    messages.insert({ ...msg, id: 'late', convId: otherChat, content: '测试账号能登录吗？' })
    messages.insert({ ...own, id: 'ack', convId: otherChat, content: '收到', replyTo: undefined })
    const ambiguous = service.todos({ action: 'add', source: ref('late') })
    assert.equal(ambiguous.find(item => item.source.msgId === 'late')?.progress, 'waiting')
    for (let i = 0; i < 96; i++) messages.insert({ ...msg, id: 'later' + i, convId: otherChat, content: '后续消息' })
    const old = list().find(item => item.source.msgId === 'late')
    assert(old && !old.progress && !old.latest && old.status === 'pending')
    service.forgetReferences(otherChat)

    // 排除后即使没有打开清单就取消排除，已清理的引用也不能重新出现。
    const direct = { ...msg, convId: peer, id: 'direct', senderId: 'lin', content: '资料放在柜子里。' }
    messages.insert(direct)
    const directAdd = { action: 'add', source: ref(direct.id) }
    assert.equal(service.todos(directAdd).length, 2)
    service.save({ revision: service.view().revision, excluded: [convId] })
    service.save({ revision: service.view().revision, excluded: [] })
    service = open()
    assert.deepEqual(list().map(t => t.source.msgId), [direct.id])
    service.save({ revision: service.view().revision, excluded: [convId] })
    assert.throws(() => service.todos({ action: 'add', source: ref('second') }), /excluded/)
    service.save({ revision: service.view().revision, excluded: [] })

    // 模拟导入覆盖同一定位信息。正文变化必须使旧引用失效，恢复原文也不能复活。
    const edit = db.prepare('UPDATE messages SET content=? WHERE id=?')
    edit.run('导入的另一条消息', direct.id)
    assert.deepEqual(list(), [])
    edit.run(direct.content, direct.id)
    service = open()
    assert.deepEqual(list(), [])
    service.todos(directAdd)
    messages.deleteByConv(peer)
    service.invalidate(peer)
    assert.deepEqual(list(), [])
    messages.insert(direct)
    assert.deepEqual(ref(direct.id), directAdd.source)
    assert.deepEqual(list(), [])

    // 损坏待办文件不能阻塞普通消息或本机进展查询。
    service.todos(directAdd)
    writeFileSync(file, '{')
    service = open()
    assert.throws(list, /storage/)
    messages.insert({ ...question, id: 'new' })
    service.incoming(msgRowToView(messages.get('new')!))
    service.invalidate(peer)
    const fresh = await ask()
    assert(fresh.ok && fresh.value.points.some(p => p.source.msgId === 'new'))
    assert.equal(network, 0)
    console.log('[db-selftest] PASS —— 个人待办去重、进展、状态、隔离、失效与存储损坏')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
