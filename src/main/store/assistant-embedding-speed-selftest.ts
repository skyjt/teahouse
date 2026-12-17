import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssistantEndpoint } from '../../shared/assistant'
import { AssistantService } from '../services/assistant'
import { AssistantConfig } from './assistant-config'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo } from './msg-repo'

/** 规划和空结果确认都不计入回答请求。切换到普通话题后，模型可以直接作答。 */
export function mockSearchModel(directQuestion?: string) {
  const plans: string[] = []
  function respond(body: string): string | undefined {
    const { messages, tools } = JSON.parse(body)
    if (!tools) return
    const { question, toolResults } = JSON.parse(messages.at(-1).content)
    if (directQuestion && question === directQuestion) return
    if (toolResults?.length && toolResults[0].result?.count !== 0) return
    plans.push(body)
    if (toolResults?.length) {
      const message = { role: 'assistant', content: '没有找到。' }
      return JSON.stringify({ choices: [{ message, finish_reason: 'stop' }] })
    }
    const call = { type: 'function', id: 'search_1', function: { name: 'search_messages', arguments: '{}' } }
    const message = { role: 'assistant', content: null, tool_calls: [call] }
    return JSON.stringify({ choices: [{ message, finish_reason: 'tool_calls' }] })
  }
  function verify(privateText: RegExp) {
    assert(plans.length > 0)
    for (const body of plans) {
      assert.doesNotMatch(body, privateText)
      const { messages, tools } = JSON.parse(body)
      assert(tools.some((tool: { function: { name: string } }) => tool.function.name === 'search_messages'))
      const prompt = JSON.parse(messages.at(-1).content)
      assert.deepEqual(prompt.messages ?? [], [])
      if (!prompt.toolResults?.length) continue
      assert.equal(prompt.toolResults.length, 1)
      const call = prompt.toolResults[0]
      assert.equal(call.name, 'search_messages')
      assert.deepEqual(call.arguments, {})
      assert.equal(call.result.count, 0)
      assert.deepEqual(call.result.numbers ?? [], [])
    }
  }
  return { plans, respond, verify }
}

export async function verifyAssistantEmbeddingSpeed(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'pantry-embedding-speed-'))
  const db = openMemoryDatabase()
  const now = Date.now
  const model = mockSearchModel()
  let status = 504, requests = 0
  const server = createServer(async (req, res) => {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    res.setHeader('content-type', 'application/json')
    if (req.url === '/v1/embeddings') {
      requests++
      if (status !== 200) return res.writeHead(status).end()
      const input: string[] = JSON.parse(body).input
      res.end(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [1, 0] })) }))
    } else if (req.url === '/v1/chat/completions') {
      const turn = model.respond(body)
      if (turn) return res.end(turn)
      const content = body.includes('matches') ? '{"matches":[1]}' : '访客账号还在审批中 [1]'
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
      nameOf: () => '陈思远', selfName: () => '周宁', selfId: () => 'self',
      updated: () => {}, unread: () => {}
    })
    service.save({ revision: 0, enabled: true, chat, embedding })
    const noon = new Date().setHours(12, 0, 0, 0)
    Date.now = () => noon
    const messages = new MsgRepo(db), convId = new ConvRepo(db).ensureSingle('lin')
    const base = { convId, senderId: 'lin', isMine: false, status: 'sent', kind: 'text' } as const
    messages.insert({ ...base, id: 'origin', ts: noon - 86400_000, content: '访客账号还在审批中，通过后我通知你。' })
    messages.insert({ ...base, id: 'later', ts: noon - 3600_000, content: '外部同事的登录权限已经开通了。' })
    const search = async (briefLookup?: boolean) => {
      const text = briefLookup ? '今天有什么需要我跟进的？' : '谁发过访客账号？'
      const answer = await service.run(1, { id: 'ask', task: 'ask', text, briefLookup, convId }, () => {})
      assert(answer.ok)
      if (briefLookup) assert.equal(answer.value.briefLookup, 'checked')
      return answer.value.search
    }

    // 普通查找超时后，下一次查找及简报不再等待向量服务，简报仍可由对话模型核对。
    assert.equal(await search(), 'keyword')
    assert(service.view().embeddingOffline)
    assert.equal(await search(), 'keyword')
    assert.equal(await search(true), 'keyword')
    assert.equal(requests, 1)

    // 新模型、未保存密钥的测试均不解除当前服务的暂停。
    status = 200
    assert((await service.test(1, 'other', { ...embedding, model: 'other' })).ok)
    assert((await service.test(1, 'key', embedding, 'temporary')).ok)
    assert(service.view().embeddingOffline)
    assert.equal(await search(), 'keyword')
    assert.equal(requests, 3)
    assert((await service.test(1, 'saved', embedding)).ok)
    assert(!service.view().embeddingOffline)
    assert.equal(await search(true), 'hybrid')
    assert.equal(requests, 5)

    // 简报遇到限流也会保护普通查找。切换配置、停用再启用时可以立即查找。
    status = 429
    assert.equal(await search(true), 'keyword')
    assert.equal(await search(), 'keyword')
    assert.equal(requests, 6)
    service.save({ revision: service.view().revision, embedding: { ...embedding, model: 'other' } })
    assert(!service.view().embeddingOffline)
    assert.equal(await search(), 'keyword')
    assert.equal(requests, 7)
    service.save({ revision: service.view().revision, enabled: false })
    assert(!service.view().embeddingOffline)
    service.save({ revision: service.view().revision, enabled: true })
    status = 200
    assert.equal(await search(), 'hybrid')
    assert.equal(requests, 8)

    // 只有一个候选且已精确命中时不访问向量接口，保留来源以便点击。
    const single = new ConvRepo(db).ensureSingle('other')
    messages.insert({ ...base, convId: single, id: 'one', ts: noon, content: '访客账号还在审批中。' })
    const one = await service.run(1, { id: 'one', task: 'ask', convId: single, text: '谁发过访客账号？' }, () => {})
    assert(one.ok && one.value.search === 'keyword' && one.value.sources[0]?.msgId === 'one')
    assert.equal(requests, 8)
    model.verify(/还在审批中|通过后我通知你|登录权限已经开通了/)
  } finally {
    Date.now = now
    server.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
