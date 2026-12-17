import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AssistantEndpoint, AssistantPatch } from '../../shared/assistant'
import { AssistantConfig, normalizeEndpoint, validateKey } from './assistant-config'

const chat: AssistantEndpoint = {
  protocol: 'chat', baseUrl: 'http://127.0.0.1:8080/team/v1', model: 'chat-test', effort: 'default', adaptive: false
}
const embedding: AssistantEndpoint = { ...chat, protocol: 'embedding', model: 'vector-test' }
const cipher = {
  encryptString: (text: string) => Buffer.from(text).reverse(),
  decryptString: (data: Buffer) => data.reverse().toString()
}

let root: string
let file: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pantry-assistant-'))
  file = join(root, 'assistant.json')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('个人助手配置', () => {
  it('默认不启用、不创建文件，内网免密服务可直接保存并重启', () => {
    const config = new AssistantConfig(root)
    expect(config.view()).toMatchObject({
      revision: 0, enabled: false, name: '马仔', hints: true, followUps: false, replyStyle: 'auto', excluded: [], chat: null, embedding: null,
      hasChatKey: false, hasEmbeddingKey: false, sessionOnly: true, embeddingOffline: false
    })
    expect(() => config.save({ revision: 0, enabled: true })).toThrow('unavailable')
    expect(readdirSync(root)).toEqual([])
    const view = config.save({
      revision: 0, enabled: true, name: '  阿\u200b茶 ', chat, excluded: ['group:a', 'group:a']
    })
    expect(view).toMatchObject({ revision: 1, name: '阿茶', excluded: ['group:a'], enabled: true })
    const again = new AssistantConfig(root)
    expect(again.view()).toEqual(view)
    expect(again.keyFor(chat)).toBe('')
    view.chat!.model = 'edited'
    view.excluded.length = 0
    expect(config.view()).toEqual(again.view())
    expect(() => config.save({ revision: 0, hints: false })).toThrow('stale')
    expect(new AssistantConfig(root).view()).toEqual(again.view())
  })

  it('旧配置默认贴合对话，单独保存回复习惯保留原有服务和排除范围', () => {
    const previous = new AssistantConfig(root, cipher).save({
      revision: 0, name: '小茶', hints: false, chat, chatKey: 'test-key', enabled: true, excluded: ['group:a']
    })
    const data = JSON.parse(readFileSync(file, 'utf8'))
    delete data.settings.replyStyle
    delete data.settings.learnStyle
    writeFileSync(file, JSON.stringify(data))
    const config = new AssistantConfig(root, cipher)
    expect(config.view()).toEqual({ ...previous, replyStyle: 'auto' })
    expect(config.view().learnStyle).toBe(false)
    expect(() => config.save({ revision: 1, learnStyle: 1 } as unknown as AssistantPatch)).toThrow('parameters')
    const saved = config.save({ revision: 1, replyStyle: 'concise' })
    expect(saved).toEqual({ ...previous, revision: 2, replyStyle: 'concise' })
    expect(() => config.save({ revision: 1, replyStyle: 'casual' })).toThrow('stale')
    const again = new AssistantConfig(root, cipher)
    expect(again.view()).toEqual(saved)
    expect(again.keyFor(chat)).toBe('test-key')
    expect(again.save({ revision: 2, hints: true, learnStyle: true }).replyStyle).toBe('concise')
    expect(new AssistantConfig(root, cipher).view().learnStyle).toBe(true)
  })

  it('旧版助手升级后不自动开启跟进提醒，关闭输入框提示保留跟进偏好', () => {
    const previous = new AssistantConfig(root, cipher).save({
      revision: 0, enabled: true, chat, chatKey: 'test-key', learnStyle: true, excluded: ['group:a']
    })
    const data = JSON.parse(readFileSync(file, 'utf8'))
    delete data.settings.followUps
    writeFileSync(file, JSON.stringify(data))
    const config = new AssistantConfig(root, cipher)
    expect(config.view()).toEqual({ ...previous, followUps: false })
    config.save({ revision: 1, followUps: true })
    config.save({ revision: 2, hints: false })
    const again = new AssistantConfig(root, cipher)
    expect(again.view()).toEqual({ ...previous, revision: 3, hints: false, followUps: true })
    expect(again.save({ revision: 3, hints: true }).followUps).toBe(true)
    expect(again.save({ revision: 4, followUps: false })).toEqual({ ...previous, revision: 5 })
    expect(again.keyFor(chat)).toBe('test-key')
  })

  it('对话和向量即使同地址也分开加密，返回值不携带密钥或密文', () => {
    const config = new AssistantConfig(root, cipher)
    const view = config.save({ revision: 0, chat, embedding, chatKey: 'chat-secret', embeddingKey: 'vector-secret' })
    expect(view).toMatchObject({ hasChatKey: true, hasEmbeddingKey: true, sessionOnly: false })
    expect(view).not.toHaveProperty('chatKey')
    expect(view).not.toHaveProperty('embeddingKey')
    expect(JSON.stringify(view)).not.toContain('secret')
    expect(readFileSync(file, 'utf8')).not.toContain('secret')
    expect(readdirSync(root)).toEqual(['assistant.json'])
    const again = new AssistantConfig(root, cipher)
    expect(again.keyFor(embedding)).toBe('vector-secret')
    expect(again.keyFor(chat)).toBe('chat-secret')
    const alternate = { ...chat, model: 'another', baseUrl: chat.baseUrl + '/chat/completions/' }
    expect(again.keyFor(alternate)).toBe('chat-secret')
    expect(again.save({ revision: 1, chat: alternate, embedding: null })).toMatchObject({
      hasChatKey: true, hasEmbeddingKey: false, chat: { baseUrl: chat.baseUrl, model: 'another' }
    })
    expect(again.keyFor(embedding)).toBe('')
    expect(new AssistantConfig(root, cipher).keyFor(chat)).toBe('chat-secret')
  })

  it.each([
    { ...chat, protocol: 'responses' as const },
    { ...chat, baseUrl: 'http://127.0.0.1:8080/other/v1' }
  ])('切换到 $protocol $baseUrl 时测试、保存、改回均不沿用旧密钥', next => {
    const config = new AssistantConfig(root, cipher)
    config.save({ revision: 0, chat, chatKey: 'test-key' })
    expect(config.keyFor(next)).toBe('')
    expect(config.save({ revision: 1, chat: next }).hasChatKey).toBe(false)
    config.save({ revision: 2, chat })
    expect(new AssistantConfig(root, cipher).keyFor(chat)).toBe('')
  })

  it('仅本次有效的密钥不落盘，重启后改其他设置仍须补填或明确清空', () => {
    const config = new AssistantConfig(root)
    config.save({ revision: 0, chat, embedding, chatKey: 'session-secret', enabled: true })
    expect(config.keyFor(chat)).toBe('session-secret')
    expect(readFileSync(file, 'utf8')).not.toContain('session-secret')
    const again = new AssistantConfig(root)
    expect(again.view()).toMatchObject({ enabled: true, hasChatKey: false, missingChatKey: true, missingEmbeddingKey: false })
    expect(() => again.keyFor(chat)).toThrow('auth')
    expect(again.keyFor(embedding)).toBe('')
    again.save({ revision: 1, hints: false })
    const next = new AssistantConfig(root, cipher)
    expect(() => next.keyFor(chat)).toThrow('auth')
    next.save({ revision: 2, chatKey: 'replacement' })
    expect(next.keyFor(chat)).toBe('replacement')
    next.save({ revision: 3, chatKey: '' })
    expect(new AssistantConfig(root, cipher).keyFor(chat)).toBe('')
  })

  it('系统解密失败时保留密文，恢复后仍校验密文绑定的服务地址', () => {
    new AssistantConfig(root, cipher).save({ revision: 0, embedding, embeddingKey: 'test-key' })
    const locked = new AssistantConfig(root, { ...cipher, decryptString: () => { throw new Error('locked') } })
    expect(() => locked.keyFor(embedding)).toThrow('auth')
    expect(locked.save({ revision: 1, name: '小茶' }).missingEmbeddingKey).toBe(true)
    expect(new AssistantConfig(root, cipher).keyFor(embedding)).toBe('test-key')
    const other = { ...embedding, baseUrl: 'http://127.0.0.1:8888/v1' }
    writeFileSync(file, readFileSync(file, 'utf8').replace(embedding.baseUrl, other.baseUrl))
    expect(() => new AssistantConfig(root, cipher).keyFor(other)).toThrow('auth')
  })

  it('加密或写盘失败时不发布新配置，错误不带密钥或系统路径', () => {
    const broken = new AssistantConfig(root, { ...cipher, encryptString: (s: string) => { throw new Error(s) } })
    broken.save({ revision: 0, chat })
    expect(() => broken.save({ revision: 1, chatKey: 'secret', enabled: true })).toThrow(/^storage$/)
    expect(broken.view()).toMatchObject({ revision: 1, enabled: false, hasChatKey: false })
    expect(new AssistantConfig(root, cipher).view()).toEqual(broken.view())
    const unwritable = new AssistantConfig(file)
    expect(() => unwritable.save({ revision: 0, chat })).toThrow(/^storage$/)
    expect(unwritable.view().revision).toBe(0)
  })

  it('拒绝损坏的授权范围和非法 IPC 字段，失败不改变版本', () => {
    const config = new AssistantConfig(root)
    for (const patch of [
      null, [], {}, { revision: NaN }, { revision: 1.5 }, { revision: -1 }, { revision: '0' },
      ...[
        { replyStyle: null }, { replyStyle: 'other' }, { replyStyle: ['polite'] }, { replyStyle: undefined },
        { followUps: 'false' }, { followUps: undefined }, { followUps: 1 }, { followUps: null },
        { enabled: 0 }, { hints: 'false' }, { excluded: [7] }, { excluded: [null] }, { excluded: [''] },
        { excluded: ['a'.repeat(129)] }, { excluded: 'all' }, { name: '' }, { name: '茶'.repeat(13) },
        { chatKey: 'orphan' }, { chat, chatKey: null }, { embedding: chat }, { chat: embedding },
        { hasChatKey: true }, { chat: { ...chat, apiKey: 'secret' } }
      ].map(p => ({ revision: 0, ...p }))
    ]) expect(() => config.save(patch as AssistantPatch)).toThrow(/^(parameters|auth)$/)
    expect(config.view().revision).toBe(0)
    config.save({ revision: 0, enabled: true, chat, excluded: ['test'] })
    writeFileSync(file, readFileSync(file, 'utf8').replace('"test"', 'false'))
    expect(new AssistantConfig(root).view().enabled).toBe(false)
  })

  it('校验模型、协议、思考组合、地址和请求头', () => {
    for (const partial of [
      { model: ' ' }, { model: 1 }, { model: 'two words' }, { protocol: 'other' }, { adaptive: 'false' },
      { effort: 'unknown' }, { adaptive: true }, { protocol: 'embedding', effort: 'off' },
      { protocol: 'claude', effort: 'low' }, { protocol: 'claude', adaptive: true, effort: 'off' }
    ]) expect(() => normalizeEndpoint({ ...chat, ...partial })).toThrow('parameters')
    const claude = { ...chat, protocol: 'claude', adaptive: true, effort: 'medium' }
    expect(normalizeEndpoint(claude)).toEqual(claude)
    for (const baseUrl of [null, 'file:///tmp', 'http://u:p@localhost', chat.baseUrl + '/messages']) {
      expect(() => normalizeEndpoint({ ...chat, baseUrl })).toThrow('address')
    }
    for (const key of [null, 1, 'key\r\nx: y', 'key\0', '密钥', 'x'.repeat(4097)]) {
      expect(() => validateKey(key)).toThrow('auth')
    }
  })
})
