import type { RemoteInfo } from 'node:dgram'
import { createConnection } from 'node:net'
import { EventEmitter } from 'node:events'
import {
  MSG_TYPES,
  TEXT_UDP_LIMIT,
  TIMINGS,
  UDP_MAX_PAYLOAD,
  type AckPayload,
  type Envelope,
  type MsgPayload,
  type Timings
} from '../../shared/protocol'
import { decodeTcpEnvelopeObject, encode, makeEnvelope } from './codec'
import { encodeFrame, FrameReader } from './frame'
import { planTextDelivery, type TextEnvelope } from './text-delivery'
import type { UdpChannel } from './udp'
import type { PeerRegistry } from './peer-registry'

// 可靠消息通道（protocol §7.2）：msg + ack、退避重传、离线补发、持久化去重。
// 存储经接口注入：生产用 SQLite repo，测试用内存实现 —— 本模块保持零 Electron / 零 native 依赖。

export interface QueueStore {
  enqueue(msgId: string, peerId: string, envelopeJson: string, created: number): void
  listByPeer(peerId: string): Array<{ msgId: string; envelopeJson: string }>
  /** 复合键删除：群消息同一 msgId 会给多个收件人各排一条（§7.4） */
  remove(msgId: string, peerId: string): void
  /** 撤回原文时一并删除所有收件人的副本，包括已退群的离线成员。 */
  removeMessage(msgId: string): void
  /** 清理过期与超限条目，返回被裁剪的 (msgId, peerId) 对 */
  prune(ttlMs: number, maxPerPeer: number): Array<{ msgId: string; peerId: string }>
}

export interface DedupStore {
  has(msgId: string): boolean
  add(msgId: string, recvTs: number): void
  /** 同步写入文本和去重标记，已提交的重复消息跳过 persist，失败则回滚并抛错。 */
  commitText(msgId: string, recvTs: number, persist: () => void): void
  prune(ttlMs: number): void
}

/** incoming 的文本处理器须同步写库，通知、群资料同步等副作用留到提交后执行。 */
export type AfterCommit = (effect: () => void) => void

export type SendOutcome = 'sent' | 'queued' | 'failed'

interface PendingEntry {
  msgId: string
  timer: ReturnType<typeof setTimeout> | null
  expected: { ip: string; udpPort: number } | null
  settle: (acked: boolean) => void
}

interface Delivery {
  msgId: string
  controller: AbortController
  result: Promise<SendOutcome>
  enqueueOnFailure: boolean
}

interface FlushBatch {
  items: Map<string, string>
  refresh: boolean
}

export class Messenger extends EventEmitter {
  private readonly screenSeen = new Map<string, number>()
  private readonly udp: UdpChannel
  private readonly registry: PeerRegistry
  private readonly selfId: string
  private readonly queue: QueueStore
  private readonly dedup: DedupStore
  private readonly t: Timings
  private readonly pending = new Map<string, PendingEntry>()
  private readonly flushing = new Map<string, FlushBatch>()
  private readonly deliveries = new Map<string, Delivery>()

  constructor(opts: {
    udp: UdpChannel
    registry: PeerRegistry
    selfId: string
    queue: QueueStore
    dedup: DedupStore
    timings?: Partial<Timings>
  }) {
    super()
    this.udp = opts.udp
    this.registry = opts.registry
    this.selfId = opts.selfId
    this.queue = opts.queue
    this.dedup = opts.dedup
    this.t = { ...TIMINGS, ...opts.timings }

    this.udp.on('envelope', (env: Envelope, known: boolean, rinfo: RemoteInfo) => {
      if (known) this.handle(env, rinfo)
    })
    // 对端上线（发现层判定）→ 补发发车
    this.registry.on('online', (nodeId: string) => {
      this.flushQueueSafely(nodeId)
    })
  }

  /** ACK 确认即 sent，重传耗尽后入队为 queued，无法写入队列为 failed。 */
  sendUserMessage(peerId: string, env: Envelope): Promise<SendOutcome> {
    return this.deliver(peerId, env, false)
  }

  /** 上线自动补发和点击重发可能重叠。同一收件人的同一条消息只发送一次，也只结算一次。 */
  private deliver(peerId: string, env: Envelope, fromQueue: boolean): Promise<SendOutcome> {
    const key = this.queueKey(peerId, env.id)
    const existing = this.deliveries.get(key)
    if (existing) {
      // 手动重发即使与自动补发重叠，失败后也要保留一次新的排队机会。
      if (!fromQueue) existing.enqueueOnFailure = true
      return existing.result
    }
    const controller = new AbortController()
    const result = this.sendAwaitAck(peerId, env, controller.signal).then<SendOutcome>(acked => {
      if (controller.signal.aborted) return 'queued'
      if (acked) {
        // 手动重发也必须清掉持久化队列，以及本轮补发尚未处理的快照项。
        this.flushing.get(peerId)?.items.delete(env.id)
        try {
          this.queue.remove(env.id, peerId)
        } catch (err) {
          // 对方已确认，下次刷新可按原 ID 去重并再次清理。
          console.warn('[messenger] 已确认消息出队失败', (err as NodeJS.ErrnoException)?.code)
        }
        return 'sent'
      }
      const stillQueued = this.flushing.get(peerId)?.items.has(env.id)
      if (delivery.enqueueOnFailure && !stillQueued) {
        try {
          this.queue.enqueue(env.id, peerId, JSON.stringify(env), Date.now())
        } catch (err) {
          console.warn('[messenger] 消息入队失败', (err as NodeJS.ErrnoException)?.code)
          return 'failed'
        }
      }
      // 自动补发也可能遇到临时写入故障。保留原排队时间，下次心跳再触发补发。
      if (delivery.enqueueOnFailure || stillQueued) this.registry.markOffline(peerId)
      return 'queued'
    }).finally(() => this.deliveries.delete(key))
    const delivery: Delivery = { msgId: env.id, controller, result, enqueueOnFailure: !fromQueue }
    this.deliveries.set(key, delivery)
    return result
  }

  /** 可靠发送但不入队（文件控制报文用——对方离线时直接失败，决议 #4） */
  async sendReliable(peerId: string, env: Envelope, signal?: AbortSignal): Promise<boolean> {
    const acked = await this.sendAwaitAck(peerId, env, signal)
    if (!acked && !signal?.aborted) this.registry.markOffline(peerId)
    return acked
  }

  /** 尽力而为单发：不重试、不等 ACK、不改在线状态，丢失由对端超时兜底。
   *  供 avatar miss 等提示型报文使用（决议 #249）——旧端整包忽略且不回 ACK，
   *  走可靠通道会把对端误判为离线，故必须用本方法。仅限 UDP 单包大小。 */
  sendBestEffort(peerId: string, env: Envelope): void {
    const record = this.registry.get(peerId)
    if (!record) return
    const buf = encode(env)
    if (buf.length > UDP_MAX_PAYLOAD) return
    this.udp.sendBuffer(buf, record.ip, record.udpPort)
  }

  /** 对端上线后按原顺序补发；中途再失败即停（保持顺序，等下次上线） */
  async flushQueue(peerId: string): Promise<void> {
    const active = this.flushing.get(peerId)
    if (active) {
      active.refresh = true
      return
    }
    const batch: FlushBatch = {
      items: new Map(this.queue.listByPeer(peerId).map(item => [item.msgId, item.envelopeJson])),
      refresh: false
    }
    this.flushing.set(peerId, batch)
    try {
      for (const [msgId, json] of batch.items) {
        let env: Envelope
        try {
          env = JSON.parse(json) as Envelope
        } catch {
          this.queue.remove(msgId, peerId) // 损坏条目直接清掉
          continue
        }
        if (isText(env)) {
          // 排队期间可能降级。永久不兼容的消息不能反复误报离线、挡住后面的正常补发。
          const plan = planTextDelivery(env, [peerId], id => this.registry.get(id)?.profile.caps)
          if (plan.result !== 'ok') {
            this.queue.remove(msgId, peerId)
            if (env.payload.kind === 'text') this.emit('status', msgId, 'failed')
            continue
          }
          env = plan.deliveries[0].env
        }
        ;(env.payload as { resend?: boolean }).resend = true
        const outcome = await this.deliver(peerId, env, true)
        if (outcome === 'sent') this.emit('status', msgId, 'sent')
        else if (batch.items.has(msgId)) break // 撤回的条目已从快照移除，继续补发后面的消息
      }
    } finally {
      this.flushing.delete(peerId)
      // 补发期间可能又经历一次下线、入队、上线。本轮快照不含新消息。
      if (batch.refresh && this.registry.get(peerId)?.online) this.flushQueueSafely(peerId)
    }
  }

  /** 周期清理（启动 + 每小时）：返回被裁剪的 (msgId, peerId) 供上层标 failed */
  prune(): Array<{ msgId: string; peerId: string }> {
    this.dedup.prune(this.t.dedupTtl)
    const pruned = this.queue.prune(this.t.queueTtl, this.t.queueMaxPerPeer)
    for (const { msgId, peerId } of pruned) this.flushing.get(peerId)?.items.delete(msgId)
    return pruned
  }

  /** 群成员可能已变更，撤回须按原消息 ID 取消全部投递和补发，不能依赖当前成员名单。 */
  dropQueuedMessage(msgId: string): void {
    for (const batch of this.flushing.values()) batch.items.delete(msgId)
    for (const delivery of this.deliveries.values()) {
      if (delivery.msgId === msgId) delivery.controller.abort()
    }
    // PK 等仅走可靠发送的消息不在 deliveries 中，也要停止重试。
    for (const entry of this.pending.values()) {
      if (entry.msgId === msgId) entry.settle(false)
    }
    this.queue.removeMessage(msgId)
  }

  /** TCP 控制帧入口：复用同一套入站白名单、去重和事件分发。 */
  acceptTcpEnvelope(raw: Envelope, remoteAddress?: string): boolean {
    const result = decodeTcpEnvelopeObject(raw)
    if (!result.ok || !result.known) return false
    const env = result.env
    if (env.from === this.selfId) return false
    if (!isReliableControlType(env.type)) {
      return false
    }
    if (env.type === MSG_TYPES.screen) {
      if (!this.isScreenSource(env.from, remoteAddress)) return false
      if (!this.seenScreen(env)) this.emit('incoming', env, { address: remoteAddress })
      return true
    }
    if (isText(env)) return this.receiveText(env)
    if (this.dedup.has(env.id)) return true
    this.dedup.add(env.id, Date.now())
    this.emit('incoming', env)
    return true
  }

  /** 两种传输共用同一提交边界。写入失败时 UDP 不回 ACK，TCP 返回失败，允许按原 ID 重试。 */
  private receiveText(env: Envelope, rinfo?: RemoteInfo): boolean {
    const effects: Array<() => void> = []
    const afterCommit: AfterCommit = effect => effects.push(effect)
    try {
      this.dedup.commitText(env.id, Date.now(), () => {
        this.emit('incoming', env, rinfo, afterCommit)
      })
    } catch (err) {
      console.warn('[messenger] 文本写入失败，等待重试', (err as NodeJS.ErrnoException)?.code)
      return false
    }
    for (const effect of effects) {
      try { effect() }
      catch (err) {
        // 已提交的正文仍需确认，避免窗口关闭等通知异常引起重复投递。
        console.warn('[messenger] 文本提交后通知失败', (err as NodeJS.ErrnoException)?.code)
      }
    }
    return true
  }

  /** 发送并等待 ACK：按 ackRetrySchedule 退避重发，每次重发都重读对端最新地址。
   *  等待表按 (收件人, 信封 id) 复合键——群消息同一信封并发发往多个成员互不串线（§7.4） */
  private sendAwaitAck(peerId: string, env: Envelope, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted || this.udp.localAddress === '') return Promise.resolve(false)
    // 纯 ASCII 消息可能正文已超过 800 B、整包仍不足 1200 B，UDP 解码器会直接拒绝。
    if (isText(env) && Buffer.byteLength(env.payload.text, 'utf8') > TEXT_UDP_LIMIT) {
      return this.sendTcpAwaitAck(peerId, env, signal)
    }
    const buf = encode(env)
    if (buf.length > UDP_MAX_PAYLOAD) {
      return this.sendTcpAwaitAck(peerId, env, signal)
    }
    return new Promise((resolve) => {
      const key = this.queueKey(peerId, env.id)
      const old = this.pending.get(key)
      old?.settle(false) // 不走投递队列的控制报文同键重入时先了结旧等待

      const entry: PendingEntry = {
        msgId: env.id,
        timer: null,
        expected: null,
        settle: (acked: boolean) => {
          if (this.pending.get(key) !== entry) return
          this.pending.delete(key)
          if (entry.timer) clearTimeout(entry.timer)
          signal?.removeEventListener('abort', abort)
          resolve(acked)
        }
      }
      this.pending.set(key, entry)
      const abort = (): void => entry.settle(false)
      signal?.addEventListener('abort', abort, { once: true })

      const delays = this.t.ackRetrySchedule
      let attempt = 0
      const step = (): void => {
        if (attempt === delays.length) {
          void this.sendTcpAwaitAck(peerId, env, signal).then((acked) => entry.settle(acked))
          return
        }
        const record = this.registry.get(peerId)
        if (!record) {
          queueMicrotask(() => entry.settle(false))
          return
        }
        entry.expected = { ip: record.ip, udpPort: record.udpPort }
        this.udp.sendBuffer(buf, record.ip, record.udpPort)
        entry.timer = setTimeout(step, delays[attempt])
        attempt += 1
      }
      step()
    })
  }

  private sendTcpAwaitAck(peerId: string, env: Envelope, signal?: AbortSignal): Promise<boolean> {
    // UDP 等待重试期间所选地址可能已经失效，空串交给 net.connect 会退回系统路由。
    if (signal?.aborted || this.udp.localAddress === '') return Promise.resolve(false)
    const record = this.registry.get(peerId)
    if (!record) return Promise.resolve(false)
    return new Promise((resolve) => {
      let settled = false
      const socket = createConnection({ host: record.ip, port: record.profile.tcpPort, localAddress: this.udp.localAddress })
      let timer: ReturnType<typeof setTimeout>
      const settle = (ok: boolean): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        socket.destroy()
        resolve(ok)
      }
      timer = setTimeout(() => settle(false), 7_000)
      const abort = (): void => settle(false)
      signal?.addEventListener('abort', abort, { once: true })
      const reader = new FrameReader(
        (frame) => {
          if (frame.type === 'msg-ack' && frame.ackFor === env.id) {
            settle(true)
            return
          }
          if (frame.type === 'err') settle(false)
        },
        () => undefined,
        () => settle(false)
      )

      socket.setNoDelay(true)
      socket.on('connect', () => {
        if (this.udp.localAddress === '') return settle(false)
        socket.write(encodeFrame({ type: 'msg', envelope: env }))
      })
      socket.on('data', (chunk) => reader.feed(chunk))
      socket.on('error', () => settle(false))
      socket.on('close', () => settle(false))
    })
  }

  private queueKey(peerId: string, msgId: string): string {
    return `${peerId}|${msgId}`
  }

  private flushQueueSafely(peerId: string): void {
    this.flushQueue(peerId).catch((err) => {
      if (isDatabaseClosedError(err)) return
      console.warn('[messenger] 补发队列刷新失败：', err)
    })
  }

  private handle(env: Envelope, rinfo: RemoteInfo): void {
    if (env.from === this.selfId) return

    if (env.type === MSG_TYPES.ack) {
      const ackFor = (env.payload as AckPayload).ackFor
      const entry = this.pending.get(`${env.from}|${ackFor}`)
      if (entry?.expected?.ip === rinfo.address && entry.expected.udpPort === rinfo.port) {
        entry.settle(true)
      }
      return
    }

    // 文本在提交后确认，其他控制动作保留原有的即时 ACK 语义。
    if (isReliableControlType(env.type)) {
      // 屏幕授权绑定原有地址；不能先 touch 把不可信来源变成当前地址。
      if (env.type === MSG_TYPES.screen && !this.isScreenSource(env.from, rinfo.address)) return
      if (env.type !== MSG_TYPES.screen && this.registry.get(env.from)) {
        const record = this.registry.touch(env.from, rinfo.address, rinfo.port)
        if (!record) return
      }
      const text = isText(env)
      if (text && !this.receiveText(env, rinfo)) return
      const ack = makeEnvelope<AckPayload>(MSG_TYPES.ack, this.selfId, { ackFor: env.id })
      this.udp.send(ack, rinfo.address, rinfo.port)
      if (text) return

      if (env.type === MSG_TYPES.screen) {
        if (!this.seenScreen(env)) this.emit('incoming', env, rinfo)
        return
      }

      if (this.dedup.has(env.id)) return // 补发/重传造成的重复，只应答不重复处理
      this.dedup.add(env.id, Date.now())
      this.emit('incoming', env, rinfo)
    }
  }
  private isScreenSource(peerId: string, ip?: string): boolean {
    const peer = this.registry.get(peerId)
    return Boolean(peer && ip && peer.ip === ip.replace(/^::ffff:/, ''))
  }

  private seenScreen(env: Envelope): boolean {
    const now = Date.now()
    for (const [key, time] of this.screenSeen) if (now - time > 120_000) this.screenSeen.delete(key)
    const key = `${env.from}|${env.id}`
    if (this.screenSeen.has(key)) return true
    if (this.screenSeen.size >= 256) this.screenSeen.delete(this.screenSeen.keys().next().value!)
    this.screenSeen.set(key, now)
    return false
  }
}

function isText(env: Envelope): env is TextEnvelope {
  if (env.type !== MSG_TYPES.msg) return false
  const { kind } = env.payload as MsgPayload
  return kind === 'text' || kind === 'group-text'
}

function isDatabaseClosedError(err: unknown): boolean {
  return err instanceof Error && /database connection is not open/i.test(err.message)
}

function isReliableControlType(type: string): boolean {
  return (
    type === MSG_TYPES.msg ||
    type === MSG_TYPES.fileCtl ||
    type === MSG_TYPES.group ||
    type === MSG_TYPES.avatar ||
    type === MSG_TYPES.update ||
    // 共享文件柜控制面（§8.2）：list-ok 常超 UDP 上限，必须能走 TCP 控制帧兜底
    type === MSG_TYPES.share || type === MSG_TYPES.screen
  )
}
