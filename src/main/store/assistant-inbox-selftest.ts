import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssistantEndpoint } from '../../shared/assistant'
import { nwtCaptureId, nwtKey, type NwtMessage, type NwtPeer } from '../../shared/nwt'
import { AssistantService } from '../services/assistant'
import { AssistantConfig } from './assistant-config'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo } from './msg-repo'
import { NwtHistory } from './nwt-history'

interface Step {
  args: Record<string, unknown>
  total: number
  channels?: Record<string, number>
}

export async function verifyAssistantInbox(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'pantry-inbox-'))
  const db = openMemoryDatabase()
  const bodies: string[] = []
  let calls: Record<string, unknown>[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    const args = calls[bodies.length]
    bodies.push(body)
    if (req.url !== '/v1/chat/completions') { res.writeHead(404).end(); return }
    const call = {
      type: 'function', id: 'inbox_' + bodies.length,
      function: { name: 'inbox_stats', arguments: JSON.stringify(args) }
    }
    // 故意让模型否认已有记录或编造数字，主进程只能采用本机统计。
    const content = calls.length > 1 ? '没有收到任何消息。' : '一共收到 98765 条。'
    const message = { role: 'assistant', content: args ? null : content, tool_calls: args ? [call] : undefined }
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message, finish_reason: args ? 'tool_calls' : 'stop' }] }))
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address !== 'string')
    const day = { start: '2025-05-06', end: '2025-05-07' }
    const midnight = new Date(day.start + 'T00:00').getTime()
    const nwt = new NwtHistory(db, 'native')
    const peer: NwtPeer = {
      uid: 'ab'.repeat(16), ip: '192.0.2.1', name: '小林', group: '', client: 'nwt', online: false, seen: midnight
    }
    nwt.contact(peer)
    const key = nwtKey(peer)
    const incoming: NwtMessage = {
      id: 'old', ip: peer.ip, conversation: key, at: midnight - 1, text: '兼容私密正文', state: 'received'
    }
    nwt.add(incoming, false)
    nwt.add({ ...incoming, id: 'midnight', at: midnight }, false)
    nwt.add({ ...incoming, id: 'picture', at: new Date(day.start + 'T09:16').getTime(), text: '',
      parts: [{ kind: 'image', key: '私密图片键', state: 'ready' }] }, false)
    const file = { state: 'saved', name: '保密附件.pdf', size: 3 } as const
    nwt.add({ ...incoming, id: 'file', at: new Date(day.start + 'T09:15').getTime(), file }, false)
    nwt.add({ ...incoming, id: 'next', at: new Date(day.end + 'T00:00').getTime(), file }, false)
    nwt.markRead(key, 'next')
    assert.equal(nwt.unreadCount(), 0)

    // 先落库、读完再开启助手。收信统计无需把正文送去做向量检索。
    const service = new AssistantService({
      config: new AssistantConfig(dir), database: () => db, adapterAddress: () => undefined,
      nameOf: id => id === 'lin' ? '小林' : '郭同学', selfName: () => '本人', selfId: () => 'self',
      updated: () => {}, unread: () => {}
    })
    const deltas: string[] = []
    const ask = (text: string, convId?: string) => service.run(1, { id: 'inbox', task: 'ask', text, convId }, s => deltas.push(s))
    const question = '2025 年五一收假第一天，我的小窗热闹吗？再单拎出内网通早上九点一刻到九点半的附件，标下是哪位送来的。'
    assert.deepEqual(await ask(question), { ok: false, error: 'disabled' })
    assert.equal(bodies.length, 0)
    const chat: AssistantEndpoint = {
      protocol: 'chat', baseUrl: 'http://127.0.0.1:' + address.port, model: 'test', effort: 'default', adaptive: false
    }
    const convs = new ConvRepo(db), messages = new MsgRepo(db)
    const group = convs.ensureGroup('team'), single = convs.ensureSingle('lin'), excluded = convs.ensureSingle('private')
    service.save({ revision: 0, enabled: true, chat, embedding: { ...chat, protocol: 'embedding' }, excluded: [excluded] })

    const run = async (text: string, plan: Record<string, unknown>[], convId?: string) => {
      calls = plan
      bodies.length = deltas.length = 0
      const result = await ask(text, convId)
      const requests = bodies.join('')
      const displayed = JSON.stringify(result) + deltas.join('')
      assert.doesNotMatch(requests + displayed, /私密|保密|192\.0\.2|(?:ab){16}|compat:|郭同学/)
      assert.doesNotMatch(displayed, /98765|没有收到任何消息/)
      assert.doesNotMatch(requests, /钱同学/)
      if (!text.includes(peer.name)) assert(!requests.includes(peer.name))
      assert(bodies[0]?.includes(text), text)
      const { tools } = JSON.parse(bodies[0])
      assert(Array.isArray(tools) && tools.some(tool => tool.function.name === 'inbox_stats'), '首轮应提供 inbox_stats')
      assert(result.ok && result.value.search === 'local' && result.value.inbox, JSON.stringify(result))
      assert.deepEqual(result.value.sources, [])
      const turns = bodies.slice(1).map(body => {
        const { messages } = JSON.parse(body)
        return JSON.parse(messages.at(-1).content).toolResults
      })
      return { reply: result.value.text, turns }
    }
    const answer = async (text: string, steps: Step[], convId?: string) => {
      const { reply, turns } = await run(text, steps.map(step => step.args), convId)
      assert.equal(turns.length, steps.length)
      for (const [i, toolResults] of turns.entries()) {
        assert.equal(toolResults.length, i + 1)
        for (const [j, record] of toolResults.entries()) {
          assert.equal(record.name, 'inbox_stats')
          assert.deepEqual(record.arguments, steps[j].args)
          assert.equal(record.result.total, steps[j].total)
          for (const [source, count] of Object.entries(steps[j].channels ?? {})) {
            assert.equal(record.result.channels[source], count)
          }
        }
      }
      return reply
    }

    const interval = { start: '2025-05-06T09:15', end: '2025-05-06T09:30', source: 'nwt' }
    const files = { ...interval, kind: 'file', contacts: true }
    const combined = await answer(question, [
      { args: day, total: 3, channels: { tea: 0, nwt: 3 } }, { args: files, total: 1 }
    ])
    assert.match(combined, /茶话间 0 条 · 内网通 3 条/)
    assert.match(combined, /小林（内网通）1 条/)
    // 起点恰好收到文件，终点恰好收到图片。
    const minute = { ...interval, end: '2025-05-06T09:16' }
    await answer('内网通九点一刻那一分钟，所有类型加起来呢？', [{ args: minute, total: 1 }])

    const ipmsg = new NwtHistory(db, 'ipmsg')
    const legacy: NwtMessage = { id: 'legacy', ip: '192.0.2.2', at: midnight - 1, sender: '钱同学', text: '私密规格', state: 'received' }
    ipmsg.add(legacy, false)
    ipmsg.add({ ...legacy, id: 'unrelated', text: '不匹配的私密内容' }, false)
    const filtered = { start: '2025-05-05', end: day.start, source: 'ipmsg', keyword: '规格', contacts: true }
    const byKeyword = await answer('5 月 5 日飞鸽上哪些人提过规格？', [{ args: filtered, total: 1 }])
    assert.match(byKeyword, /钱同学（飞鸽\/飞秋互通）1 条/)

    const msg = { convId: single, senderId: 'lin', isMine: false, status: 'sent', ts: midnight, content: '私密原话' } as const
    for (const kind of ['image', 'file', 'text', 'system'] as const) messages.insert({ ...msg, kind, id: kind })
    messages.insert({ ...msg, id: 'recall', kind: 'text', status: 'recalled' })
    messages.insert({ ...msg, id: 'failed', kind: 'text', status: 'failed' })
    messages.insert({ ...msg, id: 'previous', kind: 'text', ts: midnight - 1 })
    messages.insert({ ...msg, id: 'group', kind: 'text', convId: group })
    messages.insert({ ...msg, id: 'excluded', kind: 'text', senderId: 'private', convId: excluded })
    for (let i = 0; i < 100; i++) {
      messages.insert({ ...msg, id: 'mine' + i, kind: 'text', senderId: 'self', isMine: true })
    }
    const count = '2025 年 5 月 6 日的小窗来信算下来有多厚？'
    assert.match(await answer(count, [{ args: day, total: 6 }]), /茶话间 3 条 · 内网通 3 条/)
    const other = convs.ensureSingle('other')
    messages.insert({ ...msg, id: 'other', convId: other, senderId: 'other', kind: 'text' })
    const lin = { ...day, sender: peer.name, contacts: true }
    const namesakes = await answer('这天小林在各处都敲了我几回？', [{ args: lin, total: 6 }])
    assert.match(namesakes, /小林（茶话间）3 条/)
    assert.match(namesakes, /小林（内网通）3 条/)

    // 模型指定全部来源也不能突破选中的会话或用户的排除名单。
    const all = { ...day, source: 'all' }
    assert.match(await answer(count, [{ args: all, total: 3 }], single), /3 条/)
    const native = { ...day, source: 'nwt', contacts: true }
    for (const scope of [single, group]) {
      const { reply, turns } = await run(count, [native], scope)
      assert.match(reply, /切换到全部聊天/)
      assert.doesNotMatch(reply, /小林|3 条/)
      for (const record of turns.flat()) assert.equal(record.result?.total, undefined)
    }
    // 条件不在用户问题里，不能把工具错误解释成零条，也不能采用模型随后猜出的数字。
    const invalid = await run(count, [{ ...native, sender: '猜来的名字' }])
    assert.equal(invalid.turns.length, 1)
    const failed = invalid.turns[0][0].result
    assert(failed.error && failed.total === undefined && failed.channels === undefined)
    assert.match(invalid.reply, /无法确认/)
    assert.doesNotMatch(invalid.reply, /暂无|0 条|猜来的名字/)

    bodies.length = 0
    assert.deepEqual(await ask(count, excluded), { ok: false, error: 'excluded' })
    assert.equal(bodies.length, 0)
    service.save({ revision: 1, excluded: [excluded, other, nwtCaptureId('native', key)] })
    assert.match(await answer(count, [{ args: all, total: 3 }]), /茶话间 3 条 · 内网通 0 条/)
    assert.doesNotMatch(await answer('内网通这天都有哪几位？', [{ args: native, total: 0 }]), /小林/)
    console.log('[db-selftest] PASS —— 助手多轮收信工具、会话范围、排除与隐私')
  } finally {
    server.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
