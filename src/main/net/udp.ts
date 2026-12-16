import { createSocket, type Socket, type RemoteInfo } from 'node:dgram'
import { EventEmitter } from 'node:events'
import { UDP_MAX_PAYLOAD, type Envelope } from '../../shared/protocol'
import { decode, encode } from './codec'
import { lanSubnets, type LanInterface } from './compat/lan'
import { listenAdapterBroadcast } from './adapter-broadcast'
import { listLocalAdapters } from '../util/local-network'

export interface UdpChannelOptions {
  port: number
  /** 单播绑定地址。空串表示所选网卡不可用，禁止退回所有网卡。 */
  bindAddress?: string
  /** 固定网卡时只在该网段收发广播。 */
  adapter?: LanInterface
  /** 测试用：覆盖广播目标（默认按网卡枚举 + 255.255.255.255） */
  broadcastTargets?: string[]
  /** 每源 IP 限速（protocol §1 入站校验 + tech-design §9 防泛洪） */
  rate?: { perSecond: number; burst: number }
}

interface Bucket {
  tokens: number
  last: number
}

const BUCKET_CLEANUP_THRESHOLD = 2048
const BUCKET_TTL_MS = 10 * 60_000

/**
 * UDP 通道：收发信封、广播目标计算、每源令牌桶限速。
 * 事件：'envelope' (env, known, rinfo)、'drop' (reason, rinfo?)。
 * 不依赖 Electron，可在 vitest 中直接实例化。
 */
export class UdpChannel extends EventEmitter {
  private socket: Socket | null = null
  private broadcastSocket?: Socket
  private paused = false
  private readonly buckets = new Map<string, Bucket>()
  private readonly rate: { perSecond: number; burst: number }

  constructor(private readonly opts: UdpChannelOptions) {
    super()
    this.rate = opts.rate ?? { perSecond: 30, burst: 60 }
  }

  get port(): number {
    return this.socket?.address().port ?? this.opts.port
  }

  get localAddress(): string | undefined {
    return this.paused ? '' : this.opts.adapter?.address ?? this.opts.bindAddress
  }

  /** 固定地址暂时离线时保留原绑定，不允许通配广播监听继续接收消息。 */
  setAdapterAvailable(available: boolean): void {
    this.paused = !available
  }

  async start(): Promise<void> {
    if (this.localAddress === '') throw new Error('adapter-unavailable')
    const socket = createSocket({ type: 'udp4', reuseAddr: !this.opts.adapter || process.platform !== 'linux' })
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('error', reject)
        socket.bind(this.opts.port, this.localAddress, () => {
          socket.removeListener('error', reject)
          socket.on('error', () => this.emit('drop', 'socket-error'))
          resolve()
        })
      })
      if (this.opts.adapter) {
        this.broadcastSocket = await listenAdapterBroadcast(socket.address().port, this.opts.adapter,
          (buf, rinfo) => this.onMessage(buf, rinfo))
      }
      socket.on('message', (buf, rinfo) => this.onMessage(buf, rinfo))
      try {
        socket.setBroadcast(true)
      } catch {
        // 个别受限环境不允许广播，仅单播仍可用（手动节点/扫描兜底）
      }
      this.socket = socket
    } catch (error) {
      socket.close()
      throw error
    }
  }

  async stop(): Promise<void> {
    const sockets = [this.socket, this.broadcastSocket]
    this.socket = null
    this.broadcastSocket = undefined
    await Promise.all(sockets.map(socket => socket && new Promise<void>(resolve => socket.close(resolve))))
  }

  send(env: Envelope, address: string, port: number): void {
    this.sendBuffer(encode(env), address, port)
  }

  sendBuffer(buf: Buffer, address: string, port: number): void {
    if (!this.socket || this.paused) return
    if (buf.length > UDP_MAX_PAYLOAD) {
      this.emit('drop', 'outbound-oversize')
      return
    }
    // 发送失败（断网/不可达广播地址）静默丢弃，靠协议自身的重试与心跳自愈
    this.socket.send(buf, port, address, () => undefined)
  }

  /** 向所有目标地址广播（同端口） */
  broadcast(env: Envelope): void {
    if (this.paused) return
    for (const addr of this.broadcastAddrs()) {
      this.send(env, addr, this.port)
    }
  }

  private broadcastAddrs(): string[] {
    if (this.opts.broadcastTargets) return this.opts.broadcastTargets
    if (this.opts.adapter) {
      const target = lanSubnets([this.opts.adapter])[0]?.broadcast
      return target ? [target] : []
    }
    return computeBroadcastTargets()
  }

  private allow(ip: string): boolean {
    const now = Date.now()
    let b = this.buckets.get(ip)
    if (!b) {
      b = { tokens: this.rate.burst, last: now }
      this.buckets.set(ip, b)
    }
    b.tokens = Math.min(this.rate.burst, b.tokens + ((now - b.last) / 1000) * this.rate.perSecond)
    b.last = now
    if (b.tokens < 1) return false
    b.tokens -= 1
    return true
  }

  private onMessage(buf: Buffer, rinfo: RemoteInfo): void {
    if (this.paused) return
    this.cleanupBuckets()
    if (!this.allow(rinfo.address)) {
      this.emit('drop', 'rate-limit', rinfo)
      return
    }
    const result = decode(buf)
    if (!result.ok) {
      this.emit('drop', result.reason, rinfo)
      return
    }
    this.emit('envelope', result.env, result.known, rinfo)
  }

  private cleanupBuckets(): void {
    if (this.buckets.size <= BUCKET_CLEANUP_THRESHOLD) return
    const cutoff = Date.now() - BUCKET_TTL_MS
    for (const [ip, bucket] of this.buckets) {
      if (bucket.last < cutoff) this.buckets.delete(ip)
    }
  }
}

/** 枚举所有非回环 IPv4 网卡的子网定向广播地址 + 受限广播（protocol §6.1） */
export function computeBroadcastTargets(): string[] {
  const targets = new Set<string>(['255.255.255.255'])
  for (const { broadcast } of lanSubnets(listLocalAdapters())) if (broadcast) targets.add(broadcast)
  return [...targets]
}
