import { batchConversationChanges } from './conversation-updates'
import type { ScreenRecord, ScreenState } from '../../shared/remote-view'
import { screenRecordText } from '../../i18n/messages'
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { CAPS, LEGACY_TEXT_LIMIT, TEXT_TCP_LIMIT, type Envelope, type GroupMeta, type MsgPayload } from '../../shared/protocol'
import type { ConversationView } from '../../shared/ipc'
import { ChatService } from './chat'
import type { Messenger, SendOutcome } from '../net/messenger'
import type { ConvRepo } from '../store/conv-repo'
import type { GroupRepo } from '../store/group-repo'
import type { MsgRepo, MsgRow, NewMessage } from '../store/msg-repo'

class FakeMessenger extends EventEmitter {
  sent: Array<{ peerId: string; env: Envelope<MsgPayload> }> = []
  reliableSent: Array<{ peerId: string; env: Envelope<MsgPayload> }> = []
  dropped: string[] = []
  reliableResult = true

  async sendUserMessage(peerId: string, env: Envelope<MsgPayload>): Promise<SendOutcome> {
    this.sent.push({ peerId, env })
    return 'queued'
  }

  async sendReliable(peerId: string, env: Envelope<MsgPayload>): Promise<boolean> {
    this.reliableSent.push({ peerId, env })
    return this.reliableResult
  }

  dropQueuedMessage(msgId: string): void {
    this.dropped.push(msgId)
  }

  prune(): Array<{ msgId: string; peerId: string }> {
    return []
  }
}

class FakeMsgRepo {
  rows = new Map<string, MsgRow>()
  inserted: NewMessage[] = []

  get(msgId: string): MsgRow | undefined {
    return this.rows.get(msgId)
  }

  insert(msg: NewMessage): boolean {
    this.inserted.push(msg)
    this.rows.set(msg.id, {
      id: msg.id,
      conv_id: msg.convId,
      sender_id: msg.senderId,
      is_mine: msg.isMine ? 1 : 0,
      kind: msg.kind,
      content: msg.content,
      file_ref: msg.fileRef ?? null,
      ts: msg.ts,
      seq: this.rows.size + 1,
      status: msg.status,
      reply_to: msg.replyTo
    })
    return true
  }

  recall(msgId: string): boolean {
    const row = this.rows.get(msgId)
    if (!row) return false
    row.status = 'recalled'
    row.content = ''
    row.file_ref = null
    return true
  }

  updateStatus(msgId: string, status: MsgRow['status']): void {
    const row = this.rows.get(msgId)
    if (row) row.status = status
  }

  updateScreen(id: string, screen: ScreenRecord): void {
    const row = this.rows.get(id)!
    row.file_ref = JSON.stringify({ screen })
    row.content = screenRecordText(screen)
  }

  resetStaleSending(): number {
    return 0
  }
}

class FakeConvRepo {
  bumped: Array<{ convId: string; ts: number }> = []
  unread: string[] = []
  ensured: string[] = []
  muted = new Set<string>()

  ensureSingle(peerId: string): string {
    this.ensured.push(peerId)
    return `single:${peerId}`
  }

  markRead = vi.fn(() => false)

  bump(convId: string, ts: number): void {
    this.bumped.push({ convId, ts })
  }

  incUnread(convId: string): void {
    this.unread.push(convId)
  }

  get(convId: string): { muted: number } | undefined {
    return { muted: this.muted.has(convId) ? 1 : 0 }
  }

  list(): ConversationView[] {
    return []
  }
}

class FakeGroupRepo {
  constructor(private readonly meta: GroupMeta | null = null) {}

  get(): GroupMeta | null {
    return this.meta
  }
}

function makeRow(overrides: Partial<MsgRow> = {}): MsgRow {
  return {
    id: 'msg-original',
    conv_id: 'single:node-peer',
    sender_id: 'node-self',
    is_mine: 1,
    kind: 'text',
    content: '准备撤回的内容',
    file_ref: null,
    ts: Date.now(),
    seq: 1,
    status: 'queued',
    ...overrides
  }
}

describe('ChatService 会话设置', () => {
  it('原样传递末条消息序号，仅在置读生效后刷新会话列表', async () => {
    const convRepo = new FakeConvRepo()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: new FakeMsgRepo() as unknown as MsgRepo,
      messenger: new FakeMessenger() as unknown as Messenger
    })
    const updated = vi.fn()
    chat.on('conversation-changed', batchConversationChanges(updated))
    chat.markRead('single:node-peer', 11)
    await Promise.resolve()
    expect(convRepo.markRead).toHaveBeenCalledWith('single:node-peer', 11)
    expect(updated).not.toHaveBeenCalled()

    convRepo.markRead.mockReturnValueOnce(true)
    chat.markRead('single:node-peer', 12)
    await Promise.resolve()
    expect(convRepo.markRead).toHaveBeenLastCalledWith('single:node-peer', 12)
    expect(updated).toHaveBeenCalledOnce()
  })

  it('同一同步批次内合并会话列表事件', async () => {
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: new FakeMsgRepo() as unknown as MsgRepo,
      messenger: new FakeMessenger() as unknown as Messenger
    })
    const events: Set<string>[] = []
    chat.on('conversation-changed', batchConversationChanges(ids => events.push(ids)))

    chat.sendText('node-a', '第一条')
    chat.sendText('node-b', '第二条')

    expect(events).toHaveLength(0)
    await Promise.resolve()
    expect(events).toHaveLength(1)
    expect([...events[0]]).toEqual(['single:node-a', 'single:node-b'])
  })

  it('可直接查询单个会话的免打扰状态', () => {
    const convRepo = new FakeConvRepo()
    convRepo.muted.add('single:node-peer')
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: new FakeMsgRepo() as unknown as MsgRepo,
      messenger: new FakeMessenger() as unknown as Messenger
    })

    expect(chat.isMuted('single:node-peer')).toBe(true)
    expect(chat.isMuted('single:node-other')).toBe(false)
  })
})

describe('ChatService 文本补发', () => {
  it('备份中送达未确认的私聊文本只在手动重发时投递，沿用原 ID 和引用', () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const row = makeRow({ status: 'unconfirmed', reply_to: 'reply-id' })
    msgRepo.rows.set(row.id, row)
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      messenger: messenger as unknown as Messenger
    })
    expect(messenger.sent).toHaveLength(0)
    expect(chat.resend(row.id)).toBe(true)
    expect(chat.resend(row.id)).toBe(false)
    expect(messenger.sent).toHaveLength(1)
    expect(messenger.sent[0]).toMatchObject({
      peerId: 'node-peer',
      env: { id: row.id, ts: row.ts, payload: { kind: 'text', replyTo: 'reply-id', resend: true } }
    })
  })

  it('过期清理只将仍在队列中的私聊置为失败，不能覆盖既有回执或撤回', () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const states = ['queued', 'sent', 'sending', 'recalled', 'unconfirmed']
    for (const status of states) msgRepo.rows.set(status, makeRow({ id: status, status }))
    messenger.prune = () => states.map(msgId => ({ msgId, peerId: 'node-peer' }))
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      messenger: messenger as unknown as Messenger
    })
    chat.prune()
    expect(states.map(id => msgRepo.get(id)?.status)).toEqual(['failed', 'sent', 'sending', 'recalled', 'unconfirmed'])
  })
})

describe('ChatService 撤回', () => {
  it('撤回已排队的单聊消息时，先移除原文补发队列再发送 recall 指令', async () => {
    const msgRepo = new FakeMsgRepo()
    msgRepo.rows.set('msg-original', makeRow())
    const messenger = new FakeMessenger()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })

    expect(chat.recall('msg-original')).toBe(true)

    expect(messenger.dropped).toEqual(['msg-original'])
    expect(messenger.sent).toHaveLength(1)
    expect(messenger.sent[0].peerId).toBe('node-peer')
    expect(messenger.sent[0].env.payload).toMatchObject({
      kind: 'recall',
      targetId: 'msg-original'
    })
    expect(msgRepo.get('msg-original')?.status).toBe('recalled')
    expect(msgRepo.get('msg-original')?.content).toBe('')
    expect(msgRepo.inserted[0]).toMatchObject({
      convId: 'single:node-peer',
      kind: 'system',
      content: '你撤回了一条消息',
      status: 'sent'
    })
  })

  it('自己的未完成文件消息可通过媒体撤回适配器撤回', () => {
    const msgRepo = new FakeMsgRepo()
    msgRepo.rows.set(
      'msg-file',
      makeRow({
        id: 'msg-file',
        kind: 'file',
        content: '[文件] 资料.txt',
        file_ref: JSON.stringify({
          transferId: 't-file',
          name: '资料.txt',
          size: 5,
          count: 1,
          dir: false
        }),
        status: 'sent'
      })
    )
    const messenger = new FakeMessenger()
    const recalled: string[] = []
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger,
      mediaRecall: {
        canRecall: (row: MsgRow) => row.id === 'msg-file',
        applyLocalRecall: (row: MsgRow) => recalled.push(row.id),
        applyIncomingRecall: () => true
      }
    } as never)

    expect(chat.recall('msg-file')).toBe(true)

    expect(recalled).toEqual(['msg-file'])
    expect(messenger.sent).toHaveLength(1)
    expect(messenger.sent[0].env.payload).toMatchObject({
      kind: 'recall',
      targetId: 'msg-file'
    })
    expect(msgRepo.get('msg-file')?.status).toBe('recalled')
  })

  it('收到已完成文件的迟到撤回时不隐藏本地消息', () => {
    const msgRepo = new FakeMsgRepo()
    msgRepo.rows.set(
      'msg-file-done',
      makeRow({
        id: 'msg-file-done',
        conv_id: 'single:node-bob',
        sender_id: 'node-bob',
        is_mine: 0,
        kind: 'file',
        content: '[文件] 资料.txt',
        file_ref: JSON.stringify({
          transferId: 't-file-done',
          name: '资料.txt',
          size: 5,
          count: 1,
          dir: false
        }),
        status: 'sent'
      })
    )
    const messenger = new FakeMessenger()
    new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger,
      mediaRecall: {
        canRecall: () => false,
        applyLocalRecall: () => undefined,
        applyIncomingRecall: () => false
      }
    } as never)

    messenger.emit('incoming', {
      v: 1,
      type: 'msg',
      id: 'recall-file-done',
      from: 'node-bob',
      ts: Date.now(),
      payload: { kind: 'recall', targetId: 'msg-file-done' }
    } satisfies Envelope<MsgPayload>)

    expect(msgRepo.get('msg-file-done')?.status).toBe('sent')
  })
})

describe('ChatService 私聊窗口震动', () => {
  it('发送震动走可靠通道并写本地系统提示，连续发送会被限流', async () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const convRepo = new FakeConvRepo()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })

    await expect(chat.sendNudge('node-peer')).resolves.toEqual({ ok: true })
    expect(messenger.reliableSent).toHaveLength(1)
    expect(messenger.reliableSent[0]).toMatchObject({
      peerId: 'node-peer',
      env: { type: 'msg', payload: { kind: 'nudge' } }
    })
    expect(msgRepo.inserted).toHaveLength(1)
    expect(msgRepo.inserted[0]).toMatchObject({
      id: messenger.reliableSent[0].env.id,
      convId: 'single:node-peer',
      senderId: 'node-self',
      kind: 'system',
      content: '你发送了一次窗口震动',
      status: 'sent'
    })
    expect(convRepo.bumped).toHaveLength(1)
    expect(messenger.sent).toHaveLength(0)

    const limited = await chat.sendNudge('node-peer')
    expect(limited.ok).toBe(false)
    expect(limited.reason).toBe('rate-limited')
    expect(limited.retryAfterMs).toBeGreaterThan(0)
    expect(messenger.reliableSent).toHaveLength(1)
    expect(msgRepo.inserted).toHaveLength(1)
  })

  it('收到震动写本地系统提示并触发定位事件；重复入站被接收端限流', () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const convRepo = new FakeConvRepo()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })
    const nudges: Array<{ peerId: string; convId: string }> = []
    const messages: Array<{ kind: string; text: string; convId: string }> = []
    chat.on('nudge', (event: { peerId: string; convId: string }) => nudges.push(event))
    chat.on('message', (msg: { kind: string; text: string; convId: string }) => messages.push(msg))

    const env: Envelope<MsgPayload> = {
      v: 1,
      type: 'msg',
      id: 'nudge-1',
      from: 'node-peer',
      ts: Date.now(),
      payload: { kind: 'nudge' }
    }
    messenger.emit('incoming', env)
    messenger.emit('incoming', { ...env, id: 'nudge-2' })

    expect(nudges).toHaveLength(1)
    expect(nudges[0]).toMatchObject({ peerId: 'node-peer', convId: 'single:node-peer' })
    expect(msgRepo.inserted).toHaveLength(1)
    expect(msgRepo.inserted[0]).toMatchObject({
      id: 'nudge-1',
      convId: 'single:node-peer',
      senderId: 'node-peer',
      kind: 'system',
      content: '对方发来一次窗口震动',
      status: 'sent'
    })
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({
      kind: 'system',
      text: '对方发来一次窗口震动',
      convId: 'single:node-peer'
    })
    expect(convRepo.bumped).toHaveLength(1)
    expect(convRepo.unread).toHaveLength(0)
  })

  it('免打扰会话收到震动只写提示，不触发窗口震动事件', () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const convRepo = new FakeConvRepo()
    convRepo.muted.add('single:node-peer')
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })
    const nudges: Array<{ peerId: string; convId: string }> = []
    chat.on('nudge', (event: { peerId: string; convId: string }) => nudges.push(event))

    const env: Envelope<MsgPayload> = {
      v: 1,
      type: 'msg',
      id: 'nudge-muted',
      from: 'node-peer',
      ts: Date.now(),
      payload: { kind: 'nudge' }
    }
    messenger.emit('incoming', env)

    expect(nudges).toHaveLength(0)
    expect(msgRepo.inserted).toHaveLength(1)
    expect(msgRepo.inserted[0]).toMatchObject({
      id: 'nudge-muted',
      convId: 'single:node-peer',
      kind: 'system',
      content: '对方发来一次窗口震动'
    })
    expect(convRepo.unread).toHaveLength(0)
  })
})

describe('ChatService PK', () => {
  it('发送 PK 走在线即时可靠通道，失败重试复用同一结果', async () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    messenger.reliableResult = false
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger,
      isOnline: (id) => id === 'node-peer'
    })

    const view = chat.sendPk('node-peer', 'dice')
    expect(view).toMatchObject({ kind: 'pk', text: '[PK] 骰子', status: 'sending' })
    expect(messenger.reliableSent).toHaveLength(1)
    const firstPayload = messenger.reliableSent[0].env.payload
    expect(firstPayload).toMatchObject({ kind: 'pk', game: 'dice' })
    await Promise.resolve()
    expect(msgRepo.get(view!.id)?.status).toBe('failed')

    messenger.reliableResult = true
    expect(chat.resend(view!.id)).toBe(true)
    expect(messenger.reliableSent).toHaveLength(2)
    expect(messenger.reliableSent[1].env.id).toBe(view!.id)
    expect(messenger.reliableSent[1].env.payload).toEqual(firstPayload)
  })

  it('收到 PK 落库为安全摘要，真实结果只放 file_ref', () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })
    const messages: Array<{ kind: string; text: string; pkRef?: unknown }> = []
    chat.on('message', (msg: { kind: string; text: string; pkRef?: unknown }) => messages.push(msg))

    messenger.emit('incoming', {
      v: 1,
      type: 'msg',
      id: 'pk-1',
      from: 'node-peer',
      ts: Date.now(),
      payload: { kind: 'pk', game: 'rps', result: 'scissors' }
    } satisfies Envelope<MsgPayload>)

    expect(msgRepo.inserted[0]).toMatchObject({
      id: 'pk-1',
      convId: 'single:node-peer',
      kind: 'pk',
      content: '[PK] 猜拳',
      status: 'sent'
    })
    expect(JSON.parse(msgRepo.inserted[0].fileRef ?? '{}')).toEqual({
      game: 'rps',
      result: 'scissors'
    })
    expect(messages[0]).toMatchObject({
      kind: 'pk',
      text: '[PK] 猜拳',
      pkRef: { game: 'rps', result: 'scissors' }
    })
  })
})

describe('ChatService 单聊文本和引用回复', () => {
  function setup(caps?: string[]): { chat: ChatService; msgRepo: FakeMsgRepo; messenger: FakeMessenger } {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const chat = new ChatService({
      selfId: 'node-self',
      peerCaps: () => caps,
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      messenger: messenger as unknown as Messenger
    })
    return { chat, msgRepo, messenger }
  }

  it('旧端或未知端最多收 4 KiB，发送前拒绝超限，不插入、不网络投递', () => {
    for (const caps of [undefined, [], [CAPS.markdown]]) {
      const { chat, msgRepo, messenger } = setup(caps)
      const text = '茶'.repeat(1365) + 'ab'
      expect(Buffer.byteLength(text)).toBe(LEGACY_TEXT_LIMIT + 1)
      expect(chat.checkText('node-peer', text)).toBe('legacy')
      expect(chat.sendText('node-peer', text)).toBeNull()
      expect(msgRepo.inserted).toHaveLength(0)
      expect(messenger.sent).toHaveLength(0)
      expect(chat.sendText('node-peer', text.slice(0, -1))).not.toBeNull()
    }
  })

  it('新端支持 56 KiB；JSON 转义后超过控制帧上限的原文整条拦截', () => {
    const { chat, msgRepo, messenger } = setup([CAPS.longText, CAPS.markdown])
    const text = 'a'.repeat(TEXT_TCP_LIMIT)
    const json = JSON.stringify(Array(11000).fill('12'))
    expect(Buffer.byteLength(json)).toBeLessThan(TEXT_TCP_LIMIT)
    expect(chat.checkText('node-peer', '  ', undefined, 'markdown')).toBe('invalid')
    for (const input of [text + 'a', json]) {
      expect(chat.checkText('node-peer', input, 'source', 'markdown')).toBe('oversize')
      expect(chat.sendText('node-peer', input, 'source', 'markdown')).toBeNull()
    }
    expect(msgRepo.inserted).toHaveLength(0)
    expect(messenger.sent).toHaveLength(0)
    expect(chat.checkText('node-peer', text)).toBe('ok')
    const view = chat.sendText('node-peer', text)!
    expect(view.text).toBe(text)
    msgRepo.rows.get(view.id)!.status = 'failed'
    const legacy = setup()
    legacy.msgRepo.rows.set(view.id, msgRepo.rows.get(view.id)!)
    expect(legacy.chat.resend(view.id)).toBe(false)
    expect(legacy.messenger.sent).toHaveLength(0)
  })

  it('Markdown 保留首尾缩进、引用和历史格式，重发时按当前能力降级', () => {
    const caps = [CAPS.markdown]
    const { chat, msgRepo, messenger } = setup(caps)
    const text = '    代码  \n'
    const sent = chat.sendText('node-peer', text, 'source', 'markdown')!
    expect(sent).toMatchObject({ text, format: 'markdown', replyTo: 'source' })
    expect(messenger.sent[0].env.payload).toEqual({ kind: 'text', text, format: 'markdown', replyTo: 'source' })
    const row = msgRepo.rows.get(sent.id)!
    row.status = 'failed'
    expect(chat.resend(sent.id)).toBe(true)
    expect(messenger.sent[1].env.payload).toMatchObject({ text, format: 'markdown', resend: true })
    caps.pop()
    row.status = 'queued'
    expect(chat.resend(sent.id)).toBe(true)
    expect(messenger.sent[2].env.payload).toEqual({ kind: 'text', text, replyTo: 'source', resend: true })
    expect(chat.sendText('node-peer', text, undefined, 'markdown')).toMatchObject({ format: 'markdown', text })
    expect(messenger.sent[3].env.payload).toEqual({ kind: 'text', text })
    expect(chat.sendText('node-peer', text)?.text).toBe('代码')
  })

  it('仅收到显式标记的消息在历史视图中带上 Markdown 格式', () => {
    const { chat, messenger } = setup()
    const messages: unknown[] = []
    chat.on('message', msg => messages.push(msg))
    for (const format of ['markdown', undefined]) {
      messenger.emit('incoming', {
        v: 1, type: 'msg', id: String(format), from: 'peer', ts: Date.now(),
        payload: { kind: 'text', text: '**原文**', format }
      })
    }
    expect(messages[0]).toMatchObject({ text: '**原文**', format: 'markdown' })
    expect(messages[1]).not.toHaveProperty('format')
  })

  it('发送时只在载荷和本地行携带源消息 ID', () => {
    const { chat, msgRepo, messenger } = setup()
    const view = chat.sendText('node-peer', '回复你', 'msg-source')

    expect(messenger.sent[0].env.payload).toEqual({
      kind: 'text',
      text: '回复你',
      replyTo: 'msg-source'
    })
    expect(msgRepo.inserted[0]).toMatchObject({ replyTo: 'msg-source' })
    expect(view?.replyTo).toBe('msg-source')
  })

  it('不带引用时不写入 replyTo 字段，保持历史报文形态', () => {
    const { chat, msgRepo, messenger } = setup()
    chat.sendText('node-peer', '普通消息')

    expect(messenger.sent[0].env.payload).toEqual({ kind: 'text', text: '普通消息' })
    expect(msgRepo.inserted[0].replyTo).toBeUndefined()
  })

  it('收到引用消息时保存源 ID，展示元数据由本地会话解析', () => {
    const { chat, msgRepo, messenger } = setup()
    const messages: Array<{ id: string; replyTo?: string }> = []
    chat.on('message', (msg: { id: string; replyTo?: string }) => messages.push(msg))

    messenger.emit('incoming', {
      v: 1,
      type: 'msg',
      id: 'msg-reply',
      from: 'node-peer',
      ts: Date.now(),
      payload: { kind: 'text', text: '回复你', replyTo: 'msg-source' }
    } satisfies Envelope<MsgPayload>)

    expect(msgRepo.inserted[0]).toMatchObject({ replyTo: 'msg-source', content: '回复你' })
    expect(messages[0].replyTo).toBe('msg-source')
  })

  it('重发引用消息时保留 replyTo，对端按原 id 去重', () => {
    const { chat, msgRepo, messenger } = setup()
    const view = chat.sendText('node-peer', '回复你', 'msg-source')!
    msgRepo.rows.get(view.id)!.status = 'failed'

    expect(chat.resend(view.id)).toBe(true)
    expect(messenger.sent[1].env.payload).toEqual({
      kind: 'text',
      text: '回复你',
      resend: true,
      replyTo: 'msg-source'
    })
  })
})

it('屏幕协助每场一张本地卡片：原位更新、重复幂等，不计未读且删除后不复活', async () => {
  const msgRepo = new FakeMsgRepo(), convRepo = new FakeConvRepo(), messenger = new FakeMessenger()
  const chat = new ChatService({ selfId: 'self', msgRepo: msgRepo as unknown as MsgRepo,
    convRepo: convRepo as unknown as ConvRepo, messenger: messenger as unknown as Messenger })
  const messages: unknown[] = [], updates: unknown[] = []
  chat.on('message', msg => messages.push(msg))
  chat.on('message-updated', msg => updates.push(msg))
  const state: ScreenState = { revision: 1, sessionId: 'session', peerId: 'peer', peerName: '同事', peerIp: '127.0.0.1',
    role: 'viewer', phase: 'requesting', mode: 'auto', targetFps: 10, requestedAt: 1000 }
  chat.recordScreen(state, true)
  chat.recordScreen(state, true)
  chat.recordScreen({ ...state, phase: 'active', startedAt: 3000 }, false)
  const end = { ...state, phase: 'ended' as const, startedAt: 3000, endedAt: 5500, durationMs: 2500, reason: 'user' as const }
  chat.recordScreen(end, false)
  chat.recordScreen(end, false)
  chat.recordScreen(state, true)
  expect(messages).toHaveLength(1)
  expect(updates).toHaveLength(2)
  expect(msgRepo.rows.size).toBe(1)
  expect([...msgRepo.rows.values()][0]).toMatchObject({ ts: 1000, seq: 1, status: 'sent' })
  expect(JSON.parse([...msgRepo.rows.values()][0].file_ref!).screen.phase).toBe('ended')
  expect(convRepo.unread).toEqual([])
  expect(messenger.sent).toEqual([])
  msgRepo.rows.clear()
  chat.recordScreen({ ...end, reason: 'unsupported' }, false)
  expect(msgRepo.rows.size).toBe(0)
  chat.recordScreen({ ...state, sessionId: 'inbound', role: 'sharer', phase: 'ended', endedAt: 1000, reason: 'busy' }, true)
  expect(messages).toHaveLength(2)
  expect([...msgRepo.rows.values()][0].is_mine).toBe(0)
  await Promise.resolve()
})
