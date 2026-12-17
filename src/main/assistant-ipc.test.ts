import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebContents } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IpcChannels } from '../shared/ipc'
import { registerAssistant } from './assistant-ipc'
import { generateText, listModels } from './services/assistant-transport'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
vi.mock('electron', () => ({ ipcMain: { handle: handlers.set.bind(handlers) }, safeStorage: {} }))
vi.mock('./services/assistant-transport', () => ({ generateText: vi.fn(), listModels: vi.fn() }))

const chat = { protocol: 'chat', baseUrl: 'http://127.0.0.1:8000', model: 'demo', effort: 'off', adaptive: false }
const draft = { id: 'draft', task: 'rewrite', convId: 'group:a', text: '请确认。', revision: 1 }

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'assistant-ipc-'))
  const window = (id: number) => Object.assign(new EventEmitter(), {
    id, mainFrame: {}, isDestroyed: () => false, send: vi.fn()
  }) as unknown as WebContents
  const main = window(1), settings = window(2)
  registerAssistant({
    main: () => main, settings: () => settings, closing: () => false, dataRoot: () => dir,
    database: () => null, temporaryStorage: () => false, nameOf: id => id,
    selfName: () => '本人', selfId: () => 'me', adapterAddress: () => undefined
  })
  const invoke = (sender: WebContents, channel: string, ...args: unknown[]) =>
    handlers.get(channel)!({ sender, senderFrame: sender.mainFrame }, ...args)
  const save = (revision: number, baseUrl: string) =>
    invoke(settings, IpcChannels.assistantSave, { revision, enabled: true, chat: { ...chat, baseUrl } })
  expect(save(0, chat.baseUrl)).toMatchObject({ ok: true })
  return { main, settings, save, invoke, dir }
}

describe('助手窗口和模型请求的生命周期', () => {
  afterEach(() => {
    handlers.clear()
    vi.resetAllMocks()
  })

  it('列模型只允许本应用配置窗口和主窗口，用规范地址和协议查找对应凭据', async () => {
    const { settings, main, invoke, dir } = setup()
    try {
      const channel = IpcChannels.assistantModels
      const target = { protocol: 'chat', baseUrl: chat.baseUrl + '/v1/' }
      expect(invoke(settings, IpcChannels.assistantSave, { revision: 1, chatKey: 'fixture-chat',
        embedding: { ...chat, protocol: 'embedding', effort: 'default' }, embeddingKey: 'fixture-embed'
      })).toMatchObject({ ok: true })
      vi.mocked(listModels).mockResolvedValue(['local'])
      expect(await invoke({ ...main } as WebContents, channel, 'id', target)).toMatchObject({ ok: false })
      expect(await invoke(main, channel, 'id', chat)).toMatchObject({ ok: false, error: 'parameters' })
      expect(listModels).not.toHaveBeenCalled()
      for (const [protocol, key] of [['chat', 'fixture-chat'], ['embedding', 'fixture-embed'], ['claude', '']]) {
        expect(await invoke(settings, channel, 'id', { ...target, protocol })).toEqual({ ok: true, value: ['local'] })
        expect(listModels).toHaveBeenLastCalledWith(expect.objectContaining({ apiKey: key }))
      }
      await invoke(main, channel, 'id', { ...target, baseUrl: target.baseUrl + 'proxy' })
      expect(listModels).toHaveBeenLastCalledWith(expect.objectContaining({ apiKey: '' }))
      vi.mocked(listModels).mockRejectedValueOnce(Object.assign(new Error('auth'), { status: 401, messageBody: 'secret' }))
      expect(await invoke(main, channel, 'id', target)).toEqual({ ok: false, error: 'auth', status: 401 })
      vi.mocked(listModels).mockRejectedValueOnce(new Error('unexpected body'))
      expect(await invoke(main, channel, 'id', target)).toEqual({ ok: false, error: 'unavailable' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('设置窗口切换服务后，旧请求和缺少版本的请求都不能交给新服务', async () => {
    const { main, invoke, save, dir } = setup()
    try {
      expect(save(1, 'http://127.0.0.1:8001')).toMatchObject({ ok: true })
      for (const revision of [undefined, 1]) {
        expect(await invoke(main, IpcChannels.assistantRun, { ...draft, revision })).toEqual({ ok: false, error: 'stale' })
      }
      expect(generateText).not.toHaveBeenCalled()
      vi.mocked(generateText).mockResolvedValueOnce(draft.text)
      expect(await invoke(main, IpcChannels.assistantRun, { ...draft, revision: 2 })).toMatchObject({ ok: true })
      expect(vi.mocked(generateText).mock.calls[0][0].endpoint.baseUrl).toContain(':8001')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it.each(['render-process-gone', 'did-start-loading', 'destroyed'])('%s 只取消本窗口的请求', async event => {
    const { main, settings, invoke, dir } = setup()
    try {
      vi.mocked(generateText).mockResolvedValue(draft.text)
      const running = invoke(main, IpcChannels.assistantRun, draft)
      const testing = invoke(settings, IpcChannels.assistantTest, draft.id, chat)
      main.emit(event)
      expect(vi.mocked(generateText).mock.calls.map(([opts]) => opts.signal.aborted)).toEqual([true, false])
      expect(await running).toEqual({ ok: false, error: 'cancelled' })
      expect(await testing).toEqual({ ok: true, value: null })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
