import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssistantAnswer, AssistantEndpoint } from '../../shared/assistant'
import { AssistantService } from '../services/assistant'
import { AssistantConfig } from './assistant-config'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo } from './msg-repo'

export async function verifyAssistantSemantic(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'pantry-semantic-'))
  const db = openMemoryDatabase()
  const now = Date.now
  const inputs: string[] = [], chats: string[] = [], deltas: string[] = []
  const match = '{"matches":[1]}'
  let content = match, embeddingDown = false
  let onChat: (() => void) | undefined
  const server = createServer(async (req, res) => {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    res.setHeader('content-type', 'application/json')
    if (req.url === '/v1/embeddings') {
      const texts: string[] = JSON.parse(body).input
      inputs.push(...texts)
      if (embeddingDown) return res.writeHead(503).end()
      const data = texts.map((text, index) => ({ index, embedding: /账号|登录/.test(text) ? [1, 0] : [0, 1] }))
      res.end(JSON.stringify({ data }))
    } else if (req.url === '/v1/chat/completions') {
      chats.push(body)
      onChat?.()
      if (!content) return res.writeHead(503).end()
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }))
    } else res.writeHead(404).end()
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address !== 'string')
    const chat: AssistantEndpoint = {
      protocol: 'chat', baseUrl: 'http://127.0.0.1:' + address.port, model: 'test', effort: 'default', adaptive: false
    }
    const embedding: AssistantEndpoint = { ...chat, protocol: 'embedding' }
    const service = new AssistantService({
      config: new AssistantConfig(dir), database: () => db, adapterAddress: () => undefined,
      nameOf: () => '陈思远', selfName: () => '周宁', selfId: () => 'internal-self',
      updated: () => {}, unread: () => {}
    })
    service.save({ revision: 0, enabled: true, chat, embedding })
    const date = new Date()
    const noon = date.setHours(12, 0, 0, 0)
    Date.now = () => noon
    const today = date.setHours(0, 0, 0, 0)
    const yesterday = date.setDate(date.getDate() - 1)
    const messages = new MsgRepo(db), convs = new ConvRepo(db)
    const peer = convs.ensureSingle('internal-lin'), other = convs.ensureSingle('internal-chen')
    const insert = (convId: string, id: string, ts: number, content: string) => {
      const senderId = convId.slice('single:'.length)
      messages.insert({ convId, senderId, id, ts, content, isMine: false, kind: 'text', status: 'sent' })
      return { convId, msgId: id, seq: messages.get(id)!.seq, ts, sender: '陈思远', text: content }
    }
    const hour = 60 * 60_000
    const older = insert(other, 'internal-old', yesterday - 4 * hour, '供应商账号还在审批中，通过后我通知你。')
    const origin = insert(peer, 'internal-origin', today - 4 * hour, '访客账号还在审批中，通过后我通知你。')
    const update = insert(peer, 'internal-update', noon - 3 * hour, '外部同事的登录权限已经开通了。')
    const later = insert(other, 'internal-later', noon - 2 * hour, '承包商的登录权限已经开通了。')
    const noise = insert(peer, 'internal-noise', noon - hour, '会议室的投影设备已经修好了。')
    const run = (briefLookup?: boolean, convId?: string) => service.run(1, {
      id: 'semantic', task: 'ask', text: '今天有什么需要我跟进的？', briefLookup, convId
    }, text => deltas.push(text))
    const ask = async (expected?: AssistantAnswer['briefLookup'], scope?: string) => {
      inputs.length = chats.length = 0
      const answer = await run(expected ? true : undefined, scope)
      assert(answer.ok)
      assert.equal(answer.value.briefLookup, expected)
      assert.deepEqual(deltas, [])
      assert.doesNotMatch(JSON.stringify(answer.value), /模型编造|authorId|senderId|fingerprint|directText/)
      assert.doesNotMatch([...inputs, ...chats].join(''), /internal-|single:|msgId|convId|authorId|senderId/)
      return answer.value
    }

    // 普通简报只看昨天和今天。限定会话后，另一人的同类进展不能参与向量排序或模型核验。
    const local = await ask()
    assert.deepEqual(local.brief, [{ kind: 'waiting', source: origin }])
    const invalid = { id: 'other', task: 'ask', text: '谁发过访客账号？', briefLookup: true }
    assert.deepEqual(await service.run(1, invalid, () => {}), { ok: false, error: 'parameters' })
    assert.equal(inputs.length + chats.length, 0)

    // 模型只选第一对。最后说的是投影设备，向量排序应把登录进展排到前面。
    const saved = service.todos({ action: 'add', source: origin })
    const checked = await ask('checked', peer)
    assert.equal(checked.search, 'hybrid')
    assert.deepEqual(checked.brief, [{ kind: 'waiting', source: origin, possible: update }])
    assert.deepEqual(checked.sources, [origin, update])
    assert(inputs.includes(origin.text) && inputs.includes(update.text) && inputs.includes(noise.text))
    assert.equal(chats.length, 1)
    assert(chats[0].includes(origin.text) && chats[0].includes(update.text))
    assert.doesNotMatch([...inputs, ...chats].join(''), /供应商|承包商/)
    assert.deepEqual(service.todos({ action: 'list' }), saved)

    messages.recall(noise.msgId)
    service.invalidate(peer)
    service.save({ revision: service.view().revision, embedding: null })
    assert.deepEqual((await ask('checked', peer)).brief, checked.brief)
    assert.equal(inputs.length, 0)
    assert.equal(chats.length, 1)
    service.save({ revision: service.view().revision, embedding })
    embeddingDown = true
    assert.deepEqual((await ask('checked', peer)).brief, checked.brief)
    assert(inputs.length && chats.length === 1)
    assert(service.view().embeddingOffline)
    embeddingDown = false
    for (const [reply, status] of [['{"matches":[]}', 'empty'], ['模型编造的完成通知', 'fallback'], ['', 'fallback']] as const) {
      content = reply
      const result = await ask(status, peer)
      assert.deepEqual(result.brief, local.brief)
      assert.deepEqual(result.sources, local.sources)
      assert.equal(chats.length, 1)
    }
    content = match

    // 查找过程中撤回原话，作废整轮结果。重新查找时不能沿用旧向量或模型结论。
    onChat = () => {
      messages.recall(update.msgId)
      service.invalidate(peer)
    }
    assert.deepEqual(await run(true, peer), { ok: false, error: 'cancelled' })
    onChat = undefined
    assert.deepEqual((await ask('empty', peer)).brief, local.brief)
    assert.equal(inputs.length + chats.length, 0)

    // 前天的事项有对应进展才补列为待核对。排除会话或手动关闭后不能恢复。
    service.save({ revision: service.view().revision, excluded: [peer] })
    assert.deepEqual(await run(true, peer), { ok: false, error: 'excluded' })
    const history = await ask('checked')
    assert.deepEqual(history.brief, [{ kind: 'review', source: older, possible: later }])
    assert.doesNotMatch([...inputs, ...chats].join(''), /访客账号|外部同事/)
    service.todos({ action: 'add', source: older })
    onChat = () => { service.todos({ action: 'done', source: older }) }
    assert.deepEqual(await run(true, other), { ok: false, error: 'cancelled' })
    onChat = undefined
    assert.deepEqual((await ask('empty')).brief, [])
    assert.equal(inputs.length + chats.length, 0)

    // 七个自然日包含今天，不能把上周同一天的事项夹带进来。昨天的简报只核对昨天的起点。
    const first = date.setDate(date.getDate() - 5)
    const bounded = convs.ensureSingle('internal-bounded')
    insert(bounded, 'internal-before', first - 1, '培训资料还在审批中。')
    const boundary = insert(bounded, 'internal-boundary', first, '采购账号还在审批中。')
    const result = insert(bounded, 'internal-result', noon - hour, '采购人员的登录权限已经开通了。')
    assert.deepEqual((await ask('checked', bounded)).brief, [{ kind: 'review', source: boundary, possible: result }])
    assert.doesNotMatch([...inputs, ...chats].join(''), /培训资料/)
    inputs.length = chats.length = 0
    const lookup = (text: string) => service.run(1, {
      id: 'verify', task: 'ask', text, briefLookup: true, convId: bounded
    }, () => {})
    const previous = await lookup('昨天有哪些事情还没处理？')
    assert(previous.ok && previous.value.briefDay === 'yesterday' && previous.value.briefLookup === 'empty')
    assert.deepEqual(previous.value.brief, [])
    assert.deepEqual(await lookup('写一个简短的说明'), { ok: false, error: 'parameters' })
    assert.equal(inputs.length + chats.length, 0)

    // 只有一条七天前的手动待办，所属会话不在分页结果中。删除它应取消全局核对，不影响其他限定会话。
    const quiet = convs.ensureSingle('internal-quiet')
    const manual = insert(quiet, 'internal-manual', first - 1, '整理旧档案。')
    service.todos({ action: 'add', source: manual })
    assert((await ask()).sources.some(source => source.msgId === manual.msgId))
    onChat = () => service.invalidate(quiet)
    const scoped = await ask('checked', bounded)
    onChat = () => {
      service.invalidate(quiet)
      messages.deleteByConv(quiet)
      convs.remove(quiet)
      service.forgetReferences(quiet)
    }
    assert.deepEqual(await run(true), { ok: false, error: 'cancelled' })
    onChat = undefined
    assert.doesNotMatch([...inputs, ...chats].join(''), /整理旧档案/)
    assert.deepEqual((await ask('checked')).brief, scoped.brief)
    console.log('[db-selftest] PASS —— 简报跨日语义核验、模型降级、会话范围与撤回')
  } finally {
    Date.now = now
    server.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
