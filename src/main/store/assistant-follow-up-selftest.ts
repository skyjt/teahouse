import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssistantEndpoint, AssistantSourceRef } from '../../shared/assistant'
import { AssistantService } from '../services/assistant'
import { AssistantConfig } from './assistant-config'
import { AssistantFollowUpFile } from './assistant-references'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo, textMetadata } from './msg-repo'

export function verifyAssistantFollowUp(): void {
  const dir = mkdtempSync(join(tmpdir(), 'pantry-follow-up-'))
  const db = openMemoryDatabase()
  const originalNow = Date.now
  try {
    const noon = new Date().setHours(12, 0, 0, 0)
    const hour = 60 * 60_000
    Date.now = () => noon
    const messages = new MsgRepo(db), convs = new ConvRepo(db)
    const peer = convs.ensureSingle('lin'), group = convs.ensureGroup('project')
    const file = new AssistantFollowUpFile(dir, 'self')
    let temporary = false, network = 0
    const open = (self = 'self') => new AssistantService({
      config: new AssistantConfig(dir), database: () => db, temporaryStorage: () => temporary,
      adapterAddress: () => {
        network++
        throw new Error('unexpected network')
      },
      nameOf: () => '陈思远', selfId: () => self, selfName: () => '周宁',
      updated: () => {}, unread: () => {}
    })
    let service = open()
    const check = (convId: string) => service.followUp({ action: 'check', convId })
    const dismiss = (source: AssistantSourceRef) => service.followUp({ action: 'dismiss', source })
    const chat: AssistantEndpoint = {
      protocol: 'chat', baseUrl: 'http://127.0.0.1', model: 'test', effort: 'default', adaptive: false
    }
    const msg = { convId: peer, kind: 'text', status: 'sent', senderId: 'lin', isMine: false, ts: noon - hour } as const
    const mine = { ...msg, senderId: 'self', isMine: true, ts: noon - 3 * hour }
    const question = { ...msg, id: 'question', content: '能帮忙核对验收清单吗？' }
    messages.insert(question)
    const source = { convId: peer, msgId: question.id, ts: question.ts, seq: messages.get(question.id)!.seq }
    service.save({ revision: 0, chat, embedding: { ...chat, protocol: 'embedding' }, enabled: true })
    assert.throws(() => check(peer), /disabled/)
    service.save({ revision: service.view().revision, hints: false, followUps: true })
    assert.throws(() => check(peer), /disabled/)
    assert.throws(() => dismiss(source), /disabled/)
    service.save({ revision: service.view().revision, hints: true })
    for (const request of [null, { action: 'check' }, { action: 'check', convId: 'all' }, { action: 'dismiss' }]) {
      assert.throws(() => service.followUp(request), /parameters/)
    }

    // 只有当前会话中指向本人的问题会出现。核对不会写入收起记录，也不会替用户建立待办。
    const mention = (memberId: string) => textMetadata(undefined, [{ start: 0, end: 3, memberId }])
    const ask = { ...msg, convId: group, content: '@周宁 能帮忙打印合同吗？' }
    messages.insert({ ...ask, id: 'namesake', fileRef: mention('other') })
    assert.equal(check(group), null)
    messages.insert({ ...ask, id: 'addressed', fileRef: mention('self') })
    const addressed = check(group)
    assert.equal(addressed?.source.msgId, 'addressed')
    assert.doesNotMatch(JSON.stringify(addressed), /authorId|senderId|mentionLinks|directText|fingerprint/)
    const reply = check(peer)
    assert.equal(reply?.kind, 'reply')
    assert.deepEqual(reply.source, { ...source, sender: '陈思远', text: question.content })
    convs.setMuted(peer, true)
    assert.equal(check(peer), null)
    assert.throws(() => dismiss(source), /stale/)
    assert.deepEqual(check(group), addressed)
    convs.setMuted(peer, false)
    assert.deepEqual(check(peer), reply)
    for (const stale of [{ ...source, seq: source.seq + 1 }, { ...source, convId: group }, { ...source, ts: source.ts - 1 }]) {
      assert.throws(() => dismiss(stale), /stale/)
    }
    assert.deepEqual(file.read(), [])
    assert.deepEqual(service.todos({ action: 'list' }), [])

    // 即使窗口传回的是完整原话，磁盘也只能保留引用。重启不再提示，同机另一身份不受影响。
    assert.equal(dismiss(reply.source), null)
    const saved = file.read()
    assert.deepEqual(saved.map(r => r.msgId), [question.id])
    assert.doesNotMatch(JSON.stringify(saved), /验收清单|陈思远|周宁|sender|text/)
    service = open()
    assert.equal(check(peer), null)
    assert.deepEqual(check(group), addressed)
    temporary = true
    assert.throws(() => check(peer), /temporary/)
    service.forgetReferences(peer)
    assert.deepEqual(file.read(), saved)
    temporary = false
    service = open('other')
    assert.deepEqual(check(peer), reply)
    service = open()
    messages.insert({ ...msg, id: 'next', ts: noon - hour + 1, content: '能确认培训地点吗？' })
    const next = check(peer)
    assert.equal(next?.source.msgId, 'next')
    messages.recall('next')
    service.invalidate(peer)
    assert.equal(check(peer), null)
    assert.throws(() => dismiss(next.source), /stale/)
    service.save({ revision: service.view().revision, excluded: [peer] })
    assert.throws(() => check(peer), /excluded/)
    assert.throws(() => dismiss(source), /excluded/)
    assert.deepEqual(file.read(), [])
    assert.deepEqual(check(group), addressed)

    // 已经记入个人清单的承诺不再重复提醒。审批结果可追溯到提交原文，但不自动结案。
    const task = convs.ensureSingle('task'), approval = convs.ensureSingle('approval')
    messages.insert({ ...mine, convId: task, id: 'promise', content: '我来核对访客名单。' })
    const promise = check(task)
    assert.equal(promise?.kind, 'promise')
    for (const action of ['add', 'done'] as const) {
      service.todos({ action, source: promise.source })
      assert.equal(check(task), null)
    }
    messages.insert({ ...mine, convId: approval, id: 'sent', content: '材料已提交，等审批。' })
    messages.insert({ ...msg, senderId: 'approval', convId: approval, id: 'passed', replyTo: 'sent', content: '审批通过了。' })
    const result = check(approval)
    assert.equal(result?.kind, 'approved')
    assert.equal(result.source.msgId, 'passed')
    assert.equal(result.origin?.msgId, 'sent')
    const todos = service.todos({ action: 'add', source: result.origin })
    assert.deepEqual(check(approval), result)
    assert.deepEqual(service.todos({ action: 'list' }), todos)
    service.todos({ action: 'cancelled', source: result.origin })
    assert.equal(check(approval), null)
    assert.throws(() => dismiss(result.source), /stale/)

    const old = convs.ensureSingle('archive')
    const date = new Date(noon)
    date.setHours(0, 0, 0, 0)
    const first = date.setDate(date.getDate() - 6)
    messages.insert({ ...mine, convId: old, id: 'expired', ts: first - 1, content: '我来核对访客名单。' })
    assert.equal(check(old), null)
    // 七天窗口含第一天零点。同一毫秒的文字按本机序号取最近 256 条，不能回填更早的承诺。
    messages.insert({ ...mine, convId: old, id: 'first', ts: first, content: '我来整理培训清单。' })
    const notice = { ...msg, convId: old, senderId: 'archive', ts: first, content: '内部通知' }
    for (let i = 0; i < 255; i++) messages.insert({ ...notice, id: 'notice-' + i })
    assert.equal(check(old)?.source.msgId, 'first')
    messages.insert({ ...notice, id: 'last' })
    assert.equal(check(old), null)
    service.save({ revision: service.view().revision, enabled: false })
    assert.throws(() => check(group), /disabled/)
    assert.equal(network, 0)
    console.log('[db-selftest] PASS —— 本机跟进提醒、收起、身份隔离、范围、撤回与手动状态')
  } finally {
    Date.now = originalNow
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
