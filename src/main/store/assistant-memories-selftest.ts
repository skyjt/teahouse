import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssistantEndpoint } from '../../shared/assistant'
import { AssistantService } from '../services/assistant'
import { AssistantConfig } from './assistant-config'
import { mockSearchModel } from './assistant-embedding-speed-selftest'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo } from './msg-repo'

export async function verifyAssistantMemories(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'pantry-memories-'))
  const db = openMemoryDatabase()
  const inputs: string[] = [], chats: string[] = []
  const model = mockSearchModel()
  const server = createServer(async (req, res) => {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    res.setHeader('content-type', 'application/json')
    if (req.url === '/v1/embeddings') {
      const texts: string[] = JSON.parse(body).input
      inputs.push(...texts)
      const data = texts.map((text, index) => ({ index, embedding: /访客|登录/.test(text) ? [1, 0] : [0, 1] }))
      res.end(JSON.stringify({ data }))
    } else {
      const turn = model.respond(body)
      if (turn) return res.end(turn)
      chats.push(body)
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '已核对' }, finish_reason: 'stop' }] }))
    }
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address !== 'string')
    const chat: AssistantEndpoint = {
      protocol: 'chat', baseUrl: 'http://127.0.0.1:' + address.port, model: 'test', effort: 'default', adaptive: false
    }
    let temporary = false
    const open = (id = 'self') => new AssistantService({
      config: new AssistantConfig(dir), database: () => db, temporaryStorage: () => temporary,
      nameOf: () => '陈思远', selfName: () => '周宁', selfId: () => id, adapterAddress: () => undefined,
      updated: () => {}, unread: () => {}
    })
    let service = open()
    const list = () => service.memories({ action: 'list' })
    const messages = new MsgRepo(db), convs = new ConvRepo(db)
    const convId = convs.ensureGroup('project'), other = convs.ensureGroup('other')
    const ref = (msgId: string) => {
      const { conv_id, seq, ts } = messages.get(msgId)!
      return { convId: conv_id, msgId, seq, ts }
    }
    const msg = { convId, kind: 'text', status: 'sent', senderId: 'chen', isMine: false, ts: Date.now() } as const
    const original = '访客账号的权限还在审批。'
    messages.insert({ ...msg, id: 'access', ts: new Date().setHours(0, 0, 0, 0) - 1, content: original })
    const source = ref('access')
    const remember = { action: 'remember', source }, forget = { action: 'forget', source }
    assert.throws(list, /disabled/)
    assert.throws(() => service.memories(remember), /disabled/)
    service.save({ revision: 0, enabled: true, chat, embedding: { ...chat, protocol: 'embedding' } })
    for (const invalid of [null, { action: 'add', source }, { action: 'remember' }, { ...forget, source: { ...source, seq: NaN } }]) {
      assert.throws(() => service.memories(invalid), /parameters/)
    }
    const sample = { ...msg, convId: other }, limit = '字'.repeat(1398) + '🙂'
    messages.insert({ ...sample, id: 'limit', content: limit })
    messages.insert({ ...sample, id: 'long', content: '字' + limit })
    messages.insert({ ...sample, id: 'failed', status: 'failed', content: '发送失败' })
    messages.insert({ ...sample, id: 'file', kind: 'file', content: '', fileRef: '{"name":"清单.pdf"}' })
    messages.insert({ ...sample, id: 'system', kind: 'system', content: '入群通知' })
    for (const invalid of [ref('long'), ref('failed'), ref('file'), ref('system'), { ...source, convId: other },
      { ...source, seq: source.seq + 1 }, { ...source, ts: source.ts + 1 }]) {
      assert.throws(() => service.memories({ ...remember, source: invalid }), /stale/)
    }
    const boundary = { ...remember, source: ref('limit') }
    assert.equal(service.memories(boundary)[0].source.text, limit)
    messages.recall('limit')
    assert.deepEqual(list(), [])
    assert.throws(() => service.memories(boundary), /stale/)

    // 只接受定位信息。原话和发言人来自数据库，磁盘只存引用和校验信息。
    const saved = service.memories({ ...remember, source: { ...source, text: '伪造正文', sender: '伪造姓名' } })
    assert.deepEqual(saved[0].source, { ...source, sender: '陈思远', text: original })
    assert(saved[0].createdAt > 0)
    assert.deepEqual(service.memories(remember), saved)
    assert.throws(() => service.memories({ ...forget, source: { ...source, ts: source.ts + 1 } }), /stale/)
    const file = join(dir, 'assistant-memories-' + createHash('sha256').update('self').digest('hex') + '.json')
    const json = readFileSync(file, 'utf8')
    assert.match(json, /access/)
    assert.doesNotMatch(json, /访客|陈思远|伪造/)
    temporary = true
    assert.throws(list, /temporary/)
    assert.throws(() => service.memories(forget), /temporary/)
    temporary = false
    assert.equal(readFileSync(file, 'utf8'), json)
    assert.deepEqual(open('other').memories({ action: 'list' }), [])
    service.save({ revision: service.view().revision, enabled: false })
    service = open()
    assert.throws(list, /disabled/)
    assert.throws(() => service.memories(forget), /disabled/)
    service.save({ revision: service.view().revision, enabled: true })
    assert.deepEqual(list(), saved)
    assert.equal(inputs.length + chats.length, 0)

    // 原话已在最近 64 条之外，只有另一群部分命中「外部」，也不会通过相邻消息带出原话。
    const correction = '更正，审批顺延到周五。'
    messages.insert({ ...msg, id: 'postpone', ts: source.ts, replyTo: source.msgId, content: correction })
    for (let i = 0; i < 70; i++) messages.insert({ ...msg, id: 'recent' + i, content: '会议室预订 ' + i })
    const noise = '外部大楼周末检修。'
    messages.insert({ ...msg, id: 'noise', convId: other, content: noise })
    const question = '群里说外部同事能登录了吗？'
    const ask = async (text: string, scope?: string) => {
      const answer = await service.run(1, { id: 'memory', task: 'ask', text, convId: scope }, () => {})
      assert(answer.ok)
      if (!answer.value.sources.length && answer.value.search === 'local') {
        assert.equal(chats.length, 0)
        return { ...answer.value, inputs: inputs.splice(0), prompt: '' }
      }
      assert.equal(chats.length, 1)
      return { ...answer.value, inputs: inputs.splice(0), prompt: chats.pop()! }
    }
    const withoutOriginal = async (text: string, scope?: string) => {
      const answer = await ask(text, scope)
      assert(!answer.inputs.some(text => text.includes(original)) && !answer.prompt.includes(original))
      assert(!answer.prompt.includes(correction))
      assert(!answer.sources.some(s => s.msgId === source.msgId))
    }
    const writing = await ask('帮我写一条通知，提醒外部同事登录')
    assert.deepEqual(writing.inputs, [])
    assert.deepEqual(writing.sources, [])
    assert(!writing.prompt.includes(original) && !writing.prompt.includes(noise))
    await withoutOriginal('今天' + question)
    await withoutOriginal(question, other)
    const first = await ask(question)
    assert.equal(first.search, 'hybrid')
    assert(first.inputs.includes(original) && first.prompt.includes(original))
    // 访客权限已命中，不能再把只匹配「外部」的其他聊天发给两个服务。
    assert(!first.inputs.includes(noise) && !first.prompt.includes(noise))
    assert(first.prompt.includes(correction))
    assert.deepEqual(first.sources.filter(s => s.msgId === source.msgId), [saved[0].source])
    const follow = '请问' + question
    const second = await ask(follow)
    assert.deepEqual(second.inputs, [follow])
    assert(second.prompt.includes(original))
    await withoutOriginal('群里说外部大楼周几检修？')

    // 忘记后缓存不能单独召回原话，但正常全文查找、个人待办和原消息不受影响。
    const todos = service.todos({ action: 'add', source })
    const rewriting = service.run(1, { id: 'parallel', task: 'rewrite', convId, text: '已核对' }, () => {})
    assert.deepEqual(service.memories(forget), [])
    assert((await rewriting).ok)
    assert.equal(chats.length, 1)
    assert(!chats.pop()!.includes(original))
    await withoutOriginal(question)
    assert.equal(messages.get('access')!.content, original)
    assert.deepEqual(service.todos({ action: 'list' }), todos)
    assert((await ask('谁发过访客账号？')).prompt.includes(original))
    service.memories(remember)
    service.save({ revision: service.view().revision, excluded: [convId] })
    assert.throws(() => service.memories(remember), /excluded/)
    await withoutOriginal(question)
    await withoutOriginal('谁发过访客账号？')
    model.verify(/权限还在审批|审批顺延|会议室预订|外部大楼周末检修|清单\.pdf|入群通知|发送失败|字{10}/)
    service.save({ revision: service.view().revision, excluded: [] })
    service = open()
    assert.deepEqual(list(), [])

    // 模拟导入覆盖同一定位的内容。恢复旧正文、重启也不能让已清理的引用复活。
    service.memories(remember)
    const edit = db.prepare('UPDATE messages SET content=? WHERE id=?')
    edit.run('导入的另一段原话', source.msgId)
    assert.deepEqual(list(), [])
    edit.run(original, source.msgId)
    service = open()
    assert.deepEqual(list(), [])
    writeFileSync(file, '{')
    service = open()
    assert.throws(list, /storage/)
    console.log('[db-selftest] PASS —— 个人记忆来源、隔离、失效、混合检索与向量复用')
  } finally {
    server.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
