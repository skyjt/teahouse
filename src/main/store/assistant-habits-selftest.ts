import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssistantEndpoint, AssistantPatch, AssistantRequest } from '../../shared/assistant'
import { AssistantService } from '../services/assistant'
import { AssistantConfig } from './assistant-config'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo, msgRowToView, type NewMessage } from './msg-repo'

export async function verifyAssistantHabits(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'pantry-habits-'))
  const db = openMemoryDatabase()
  const bodies: string[] = []
  let answer = ''
  const server = createServer(async (req, res) => {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    bodies.push(body)
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: answer }, finish_reason: 'stop' }] }))
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address !== 'string')
    const chat: AssistantEndpoint = {
      protocol: 'chat', baseUrl: 'http://127.0.0.1:' + address.port, model: 'test', effort: 'default', adaptive: false
    }
    const open = (id = 'self') => new AssistantService({
      config: new AssistantConfig(dir), database: () => db, adapterAddress: () => undefined,
      nameOf: () => '陈思远', selfName: () => '周宁', selfId: () => id, updated: () => {}, unread: () => {}
    })
    let service = open()
    const messages = new MsgRepo(db), convs = new ConvRepo(db)
    const convId = convs.ensureSingle('chen'), other = convs.ensureGroup('project')
    const save = (patch: Omit<AssistantPatch, 'revision'>) => service.save({ revision: service.view().revision, ...patch })
    const list = () => service.habits({ action: 'list' })
    const apply = (token: string) => service.habits({ action: 'apply', convId, token, style: 'polite' })
    const own = { convId, kind: 'text', status: 'sent', senderId: 'self', isMine: true, ts: Date.now() } as const
    const send = (id: string, content: string, extra: Partial<NewMessage> = {}, revision = service.view().revision) => {
      messages.insert({ ...own, id, content, ...extra })
      service.sentText(msgRowToView(messages.get(id)!), revision)
    }
    const receipt = (id: string, status: 'sent' | 'failed') => {
      messages.updateStatus(id, status)
      service.delivery({ id, status, convId })
    }

    // 只从开启后新发出的本人文字学习。旧设置下的发送、引用和失败回执都不计入。
    const initial = save({ enabled: true, chat })
    assert.equal(initial.learnStyle, false)
    send('before', '多谢您了')
    save({ learnStyle: true })
    send('old', '麻烦您了', {}, initial.revision)
    send('foreign', '您请说', { senderId: 'chen' })
    send('incoming', '您好呀', { isMine: false })
    send('quote', '谢谢您的帮助', { replyTo: 'before' })
    send('failed', '谢谢您的支持', { status: 'sending' })
    receipt('failed', 'failed')
    assert.deepEqual(list(), [])

    const samples = ['谢谢您', '麻烦您看一下', '辛苦您了']
    send('first', samples[0])
    send('dup', samples[0] + '！')
    send('second', samples[1])
    send('third', samples[2], { status: 'sending' })
    const [partial] = list()
    assert.equal(partial.sources.length, 2)
    assert.equal(partial.suggested, undefined)
    assert.throws(() => apply(partial.token), /stale/)
    receipt('third', 'sent')
    service.delivery({ id: 'third', status: 'sent', convId })
    const [suggestion] = list()
    assert.equal(suggestion.suggested, 'polite')
    assert.equal(suggestion.applied, undefined)
    assert.deepEqual(suggestion.sources.map(s => s.text).sort(), [...samples].sort())
    assert.throws(() => apply(partial.token), /stale/)
    assert.equal(bodies.length, 0)

    // 把例句移出普通拟稿和回顾的上下文，检查整个请求没有额外携带例句。
    const incoming = { ...own, isMine: false, senderId: 'chen', content: '会议室已预订' }
    for (let i = 0; i < 34; i++) messages.insert({ ...incoming, id: 'news' + i })
    messages.insert({ ...incoming, id: 'question', content: '资料收到了吗？' })
    messages.insert({ ...incoming, id: 'group', convId: other })
    const prompt = async (task: AssistantRequest['task'] = 'reply', scope = convId) => {
      answer = task === 'reply' ? '{"suggestions":["我确认一下"]}' :
        task === 'recap' ? '{"points":[{"text":"会议室已预订","source":1}]}' : '可以参会'
      const result = await service.run(1, {
        id: 'habit', task, convId: scope, messageId: scope === other ? 'group' : 'question', text: '可以参会'
      }, () => {})
      assert(result.ok)
      assert.equal(bodies.length, 1)
      const body = bodies.pop()!
      assert(!samples.some(text => body.includes(text)))
      const [system] = JSON.parse(body).messages
      assert.equal(system.role, 'system')
      return system.content as string
    }
    const confirmed = /本会话已确认的表达习惯/
    assert.doesNotMatch(await prompt(), confirmed)
    assert.equal(apply(suggestion.token)[0].applied, 'polite')
    send('fixed', '请您再看一下')
    assert.equal(list()[0].sources.length, 3)
    const file = join(dir, 'assistant-habits-' + createHash('sha256').update('self').digest('hex') + '.json')
    const stored = readFileSync(file, 'utf8')
    assert(!samples.some(text => stored.includes(text)))
    assert.deepEqual(open('another').habits({ action: 'list' }), [])
    service = open()
    const personalized = await prompt()
    assert.match(personalized, confirmed)
    assert.match(personalized, /礼貌周到/)
    assert.doesNotMatch(await prompt('reply', other), confirmed)
    for (const task of ['ask', 'rewrite', 'recap'] as const) assert.doesNotMatch(await prompt(task), confirmed)
    save({ replyStyle: 'concise' })
    const manual = await prompt()
    assert.match(manual, /简短直接/)
    assert.doesNotMatch(manual, confirmed)

    // 暂停保留已确认状态，仍可忘记。重新开启后不从现有聊天记录补学。
    save({ replyStyle: 'auto', learnStyle: false })
    send('paused', '烦请您确认')
    assert.doesNotMatch(await prompt(), confirmed)
    const [paused] = list()
    assert.equal(paused.applied, 'polite')
    assert.equal(paused.sources.length, 3)
    assert.deepEqual(service.habits({ action: 'forget', convId, token: paused.token }), [])
    assert.equal(messages.get('first')!.content, samples[0])
    save({ learnStyle: true })
    assert.deepEqual(list(), [])
    assert.doesNotMatch(await prompt(), confirmed)

    // 清除和暂不采用都要丢弃尚未送达的例句，迟到回执不能恢复旧样本。
    send('queued', '明白', { status: 'queued' })
    send('partial', '收到')
    assert.deepEqual(service.habits({ action: 'clear' }), [])
    receipt('queued', 'sent')
    assert.deepEqual(list(), [])
    for (const [i, value] of ['收到', '好的', '我知道了'].entries()) send('new-short' + i, value)
    const [short] = list()
    assert.equal(short.suggested, 'concise')
    send('delay', '没问题', { status: 'sending' })
    assert.deepEqual(service.habits({ action: 'defer', convId, token: short.token }), [])
    receipt('delay', 'sent')
    assert.deepEqual(list(), [])

    samples.forEach((text, i) => send('again' + i, text))
    apply(list()[0].token)
    messages.recall('again0')
    service.invalidate(convId)
    service.forgetReferences(convId, 'again0')
    assert(!list().some(h => h.applied || h.sources.some(s => s.msgId === 'again0')))
    send('prior', '请您核对')
    save({ excluded: [convId] })
    send('excluded', '劳烦您了')
    send('elsewhere', '谢谢您了', { convId: other })
    save({ excluded: [] })
    service = open()
    assert.deepEqual(list().map(h => h.convId), [other])
    send('new', '辛苦您啦')
    assert.equal(list().length, 2)
    for (let i = 0; i < 15; i++) send('cap' + i, String.fromCharCode(0x4e30 + i) + '已经处理好了')
    const recent = list().find(item => item.convId === convId)!
    assert.equal(recent.sources.length, 12)
    assert.equal(recent.sources[0].msgId, 'cap14')
    assert(!recent.sources.some(s => s.msgId === 'cap2'))
    assert.deepEqual(service.habits({ action: 'clear' }), [])
    service = open()
    assert.deepEqual(list(), [])
    assert.equal(bodies.length, 0)
    console.log('[db-selftest] PASS —— 表达习惯采样、回执、确认、隔离、暂停与清除')
  } finally {
    server.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
