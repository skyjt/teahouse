import type { ScreenRecord, ScreenState } from '../../shared/remote-view'
import { screenRecordText } from '../../i18n/messages'
import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import type { Envelope, GroupMeta, MsgPayload, ReadPayload } from '../../shared/protocol'
import { LIMITS, READ_IDS_PER_PACKET, UDP_MAX_PAYLOAD } from '../../shared/protocol'
import { encode } from '../net/codec'
import type { ConversationView, MsgReadEvent } from '../../shared/ipc'
import { ChatService } from './chat'
import type { Messenger, SendOutcome } from '../net/messenger'
import type { ConvRepo } from '../store/conv-repo'
import type { GroupRepo } from '../store/group-repo'
import type { MsgRepo, MsgRow, NewMessage } from '../store/msg-repo'
import type { ReadRepo } from '../store/read-repo'

class FakeMessenger extends EventEmitter {
  sent: Array<{ peerId: string; env: Envelope<MsgPayload> }> = []
  reliableSent: Array<{ peerId: string; env: Envelope<MsgPayload> }> = []
  bestEffort: Array<{ peerId: string; env: Envelope }> = []
  dropped: Array<{ msgId: string; peerIds: string[] }> = []
  reliableResult = true

  /** 已读回执等提示型报文走尽力而为单发（决议 #322） */
  sendBestEffort(peerId: string, env: Envelope): void {
    this.bestEffort.push({ peerId, env })
  }

  async sendUserMessage(peerId: string, env: Envelope<MsgPayload>): Promise<SendOutcome> {
    this.sent.push({ peerId, env })
    return 'queued'
  }

  async sendReliable(peerId: string, env: Envelope<MsgPayload>): Promise<boolean> {
    this.reliableSent.push({ peerId, env })
    return this.reliableResult
  }

  dropQueuedMessage(msgId: string, peerIds: string[]): void {
    this.dropped.push({ msgId, peerIds })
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

  deleteByConv(convId: string): void {
    for (const [id, row] of this.rows) if (row.conv_id === convId) this.rows.delete(id)
  }

  page(convId: string, beforeSeq: number | null, limit: number): MsgRow[] {
    const rows = [...this.rows.values()]
      .filter((row) => row.conv_id === convId)
      .filter((row) => beforeSeq === null || row.seq < beforeSeq)
      .sort((a, b) => a.seq - b.seq)
    return rows.slice(0, limit)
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

  markRead(): void {
    // no-op
  }

  remove(): void {
    // no-op
  }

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
  it('同一同步批次内合并会话列表事件', async () => {
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: new FakeMsgRepo() as unknown as MsgRepo,
      messenger: new FakeMessenger() as unknown as Messenger
    })
    const events: ConversationView[][] = []
    chat.on('convs', (convs: ConversationView[]) => events.push(convs))

    chat.sendText('node-a', '第一条')
    chat.sendText('node-b', '第二条')

    expect(events).toHaveLength(0)
    await Promise.resolve()
    expect(events).toHaveLength(1)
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

    expect(messenger.dropped).toEqual([{ msgId: 'msg-original', peerIds: ['node-peer'] }])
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

describe('ChatService 单聊引用回复（决议 #321）', () => {
  function setup(): { chat: ChatService; msgRepo: FakeMsgRepo; messenger: FakeMessenger } {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      messenger: messenger as unknown as Messenger
    })
    return { chat, msgRepo, messenger }
  }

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

describe('ChatService 已读回执（决议 #322）', () => {
  class FakeReadRepo {
    /** msgId → readerId 集合 */
    stored = new Map<string, Set<string>>()
    added: Array<{ msgId: string; readerId: string }> = []
    pending: Array<{ id: string; senderId: string }> = []
    deletedConvs: string[] = []
    removedMsgs: string[] = []

    add(msgId: string, readerId: string): boolean {
      const readers = this.stored.get(msgId) ?? new Set<string>()
      this.added.push({ msgId, readerId })
      if (readers.has(readerId)) return false
      readers.add(readerId)
      this.stored.set(msgId, readers)
      return true
    }

    readerIds(msgId: string): string[] {
      return [...(this.stored.get(msgId) ?? [])]
    }

    byMsgIds(msgIds: string[]): Map<string, string[]> {
      const map = new Map<string, string[]>()
      for (const id of msgIds) {
        const readers = this.readerIds(id)
        if (readers.length > 0) map.set(id, readers)
      }
      return map
    }

    pendingForReader(): Array<{ id: string; senderId: string }> {
      return this.pending
    }

    deleteByConv(convId: string): void {
      this.deletedConvs.push(convId)
    }

    removeByMsg(msgId: string): void {
      this.removedMsgs.push(msgId)
    }
  }

  function setup(options: {
    members?: string[]
    caps?: string[]
    pending?: Array<{ id: string; senderId: string }>
  } = {}): {
    chat: ChatService
    readRepo: FakeReadRepo
    msgRepo: FakeMsgRepo
    messenger: FakeMessenger
  } {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const readRepo = new FakeReadRepo()
    readRepo.pending = options.pending ?? []
    const members = options.members ?? ['node-self', 'node-peer']
    const caps = new Set(options.caps ?? ['rr1'])
    const groupRepo = {
      get: (groupId: string) =>
        groupId === 'g1'
          ? ({ groupId, name: '组', members, rev: 1, adminIds: [] } as unknown as GroupMeta)
          : null
    } as unknown as GroupRepo
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo,
      readRepo: readRepo as unknown as ReadRepo,
      messenger: messenger as unknown as Messenger,
      peerHasReadCap: () => caps.has('rr1')
    })
    return { chat, readRepo, msgRepo, messenger }
  }

  function readEnvs(messenger: FakeMessenger): Array<{ peerId: string; payload: ReadPayload }> {
    return messenger.bestEffort.map((item) => ({
      peerId: item.peerId,
      payload: item.env.payload as ReadPayload
    }))
  }

  /** 与 messenger.sendBestEffort 同一口径的线上字节数：超过 UDP_MAX_PAYLOAD 会被整包丢弃 */
  function readPackets(messenger: FakeMessenger): Array<{ payload: ReadPayload; bytes: number }> {
    return messenger.bestEffort.map((item) => ({
      payload: item.env.payload as ReadPayload,
      bytes: encode(item.env).length
    }))
  }

  it('打开会话时按作者分组补发回执，并本地登记避免重发', () => {
    const { chat, readRepo, messenger } = setup({
      pending: [
        { id: 'm1', senderId: 'node-peer' },
        { id: 'm2', senderId: 'node-peer' }
      ]
    })

    chat.markRead('single:node-peer')

    expect(readEnvs(messenger)).toEqual([{ peerId: 'node-peer', payload: { msgIds: ['m1', 'm2'] } }])
    expect(readEnvType(messenger)).toEqual(['read'])
    expect(readRepo.added).toEqual([
      { msgId: 'm1', readerId: 'node-self' },
      { msgId: 'm2', readerId: 'node-self' }
    ])
  })

  it('群聊回执带 groupId，且只发给仍在群的 rr1 成员', () => {
    const { chat, messenger } = setup({
      members: ['node-self', 'node-peer', 'node-quiet'],
      caps: ['rr1'],
      pending: [
        { id: 'g1', senderId: 'node-peer' },
        { id: 'g2', senderId: 'node-left' }
      ]
    })

    chat.markRead('group:g1')

    expect(readEnvs(messenger)).toEqual([{ peerId: 'node-peer', payload: { groupId: 'g1', msgIds: ['g1'] } }])
  })

  it('对端未声明 rr1 时一律不发也不登记，等下次进入会话补发', () => {
    const { chat, readRepo, messenger } = setup({ caps: [], pending: [{ id: 'm1', senderId: 'node-peer' }] })

    chat.markRead('single:node-peer')

    expect(messenger.bestEffort).toEqual([])
    expect(readRepo.added).toEqual([])
  })

  it('超过单包上限按 UDP 字节预算拆分，不再产生会被网络层丢弃的超大回执包', () => {
    // 回归（决议 #322）：消息 id 就是信封 id（36 位 UUID），按 LIMITS.readMsgIds=50 一批
    // 编码后约 2.1 KB，超过 UDP_MAX_PAYLOAD 会被 messenger 静默丢弃，而本地已登记 → 永不重发，
    // 对端界面上的「未读」永久停留。
    const pending = Array.from({ length: LIMITS.readMsgIds + 3 }, (_, i) => ({
      id: String(i).padStart(36, '0'),
      senderId: 'node-peer'
    }))
    const { chat, readRepo, messenger } = setup({ pending })

    chat.markRead('single:node-peer')

    const batches = readPackets(messenger)
    expect(batches.length).toBeGreaterThan(1)
    for (const batch of batches) {
      expect(batch.payload.msgIds.length).toBeLessThanOrEqual(READ_IDS_PER_PACKET)
      expect(batch.bytes).toBeLessThanOrEqual(UDP_MAX_PAYLOAD)
    }
    expect(batches.flatMap((b) => b.payload.msgIds).sort()).toEqual(pending.map((p) => p.id).sort())
    expect(readRepo.added).toHaveLength(pending.length)
  })

  it('消息 id 接近长度上限时继续按实际字节收缩，单包仍不超过 UDP_MAX_PAYLOAD', () => {
    const pending = Array.from({ length: READ_IDS_PER_PACKET + 5 }, (_, i) => ({
      id: String(i).padStart(2, '0').padEnd(LIMITS.id, '0'),
      senderId: 'node-peer'
    }))
    const { chat, messenger } = setup({ pending })

    chat.markRead('group:g1')

    const batches = readPackets(messenger)
    expect(batches.length).toBeGreaterThan(1)
    for (const batch of batches) {
      expect(batch.bytes).toBeLessThanOrEqual(UDP_MAX_PAYLOAD)
    }
    expect(batches.flatMap((b) => b.payload.msgIds).sort()).toEqual(pending.map((p) => p.id).sort())
  })

  it('自己发的消息与不在群里的自己都不产生回执', () => {
    // 群聊里回执按作者投递：作者是自己（脏数据）或已退群时一律不发
    const mine = setup({ pending: [{ id: 'g1', senderId: 'node-self' }] })
    mine.chat.markRead('group:g1')
    expect(mine.messenger.bestEffort).toEqual([])
    expect(mine.readRepo.added).toEqual([])

    const outside = setup({ members: ['node-peer'], pending: [{ id: 'g2', senderId: 'node-peer' }] })
    outside.chat.markRead('group:g1')
    expect(outside.messenger.bestEffort).toEqual([])
    expect(outside.readRepo.added).toEqual([])
  })

  it('入站回执只登记"我发出的"消息，重复回执幂等', () => {
    const { chat, readRepo, msgRepo, messenger } = setup()
    msgRepo.rows.set('mine', makeRow({ id: 'mine', conv_id: 'single:node-peer', sender_id: 'node-self', status: 'sent' }))
    msgRepo.rows.set(
      'theirs',
      makeRow({ id: 'theirs', conv_id: 'single:node-peer', sender_id: 'node-peer', is_mine: 0, status: 'sent' })
    )
    const events: MsgReadEvent[] = []
    chat.on('read', (ev: MsgReadEvent) => events.push(ev))

    messenger.emit('incoming', {
      v: 1,
      type: 'read',
      id: 'read-1',
      from: 'node-peer',
      ts: Date.now(),
      payload: { msgIds: ['mine', 'theirs', 'unknown'] }
    } satisfies Envelope<ReadPayload>)

    expect(readRepo.added).toEqual([{ msgId: 'mine', readerId: 'node-peer' }])
    expect(events).toEqual([{ id: 'mine', convId: 'single:node-peer', readBy: ['node-peer'] }])

    messenger.emit('incoming', {
      v: 1,
      type: 'read',
      id: 'read-2',
      from: 'node-peer',
      ts: Date.now(),
      payload: { msgIds: ['mine'] }
    } satisfies Envelope<ReadPayload>)
    expect(events).toHaveLength(1)
  })

  it('入站回执拒绝跨会话、非成员、已撤回与不参与的类型', () => {
    const { readRepo, msgRepo, messenger } = setup({ members: ['node-peer'] })
    msgRepo.rows.set('other-conv', makeRow({ id: 'other-conv', conv_id: 'single:node-other', sender_id: 'node-self' }))
    msgRepo.rows.set('recalled', makeRow({ id: 'recalled', sender_id: 'node-self', status: 'recalled' }))
    msgRepo.rows.set('sticker', makeRow({ id: 'sticker', sender_id: 'node-self', kind: 'sticker' }))

    messenger.emit('incoming', {
      v: 1,
      type: 'read',
      id: 'read-cross',
      from: 'node-peer',
      ts: Date.now(),
      payload: { msgIds: ['other-conv', 'recalled', 'sticker'] }
    } satisfies Envelope<ReadPayload>)
    expect(readRepo.added).toEqual([])

    // 群聊：汇报者必须仍是成员
    msgRepo.rows.set('g-mine', makeRow({ id: 'g-mine', conv_id: 'group:g1', sender_id: 'node-self' }))
    messenger.emit('incoming', {
      v: 1,
      type: 'read',
      id: 'read-left',
      from: 'node-left',
      ts: Date.now(),
      payload: { groupId: 'g1', msgIds: ['g-mine'] }
    } satisfies Envelope<ReadPayload>)
    expect(readRepo.added).toEqual([])

    // 无 rr1 能力的对端整体丢弃
    const gated = setup({ caps: [] })
    gated.msgRepo.rows.set('mine', makeRow({ id: 'mine', sender_id: 'node-self' }))
    gated.messenger.emit('incoming', {
      v: 1,
      type: 'read',
      id: 'read-nocap',
      from: 'node-peer',
      ts: Date.now(),
      payload: { msgIds: ['mine'] }
    } satisfies Envelope<ReadPayload>)
    expect(gated.readRepo.added).toEqual([])
  })

  it('历史分页只为自己的消息挂已读名单（决议 #322）', () => {
    const { chat, msgRepo, messenger } = setup()
    msgRepo.rows.set('mine', makeRow({ id: 'mine', conv_id: 'single:node-peer', sender_id: 'node-self', seq: 1, status: 'sent' }))
    msgRepo.rows.set(
      'theirs',
      makeRow({ id: 'theirs', conv_id: 'single:node-peer', sender_id: 'node-peer', is_mine: 0, seq: 2, status: 'sent' })
    )
    // 先经入站链路登记读者，再走历史分页：readBy 由主进程投影，渲染层不自行判定
    messenger.emit('incoming', {
      v: 1,
      type: 'read',
      id: 'read-hist',
      from: 'node-peer',
      ts: Date.now(),
      payload: { msgIds: ['mine'] }
    } satisfies Envelope<ReadPayload>)

    const page = chat.pageMessages('single:node-peer', null, 10)
    expect(page.find((m) => m.id === 'mine')?.readBy).toEqual(['node-peer'])
    expect(page.find((m) => m.id === 'theirs')?.readBy).toBeUndefined()
  })

  it('未配置 readRepo 时完全退回旧行为，不影响未读清零', () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      messenger: messenger as unknown as Messenger
    })

    expect(() => chat.markRead('single:node-peer')).not.toThrow()
    expect(messenger.bestEffort).toEqual([])
  })

  it('删除会话与撤回时同步清理已读记录', () => {
    const { chat, readRepo, msgRepo } = setup()
    msgRepo.rows.set('mine', makeRow({ id: 'mine', conv_id: 'single:node-peer', sender_id: 'node-self', status: 'sent' }))

    expect(chat.recall('mine')).toBe(true)
    expect(readRepo.removedMsgs).toEqual(['mine'])

    chat.removeConversation('single:node-peer')
    expect(readRepo.deletedConvs).toEqual(['single:node-peer'])
  })

  function readEnvType(messenger: FakeMessenger): string[] {
    return messenger.bestEffort.map((item) => item.env.type)
  }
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
