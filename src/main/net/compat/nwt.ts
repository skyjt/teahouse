import type { NwtHistory } from '../../store/nwt-history'
import { randomInt, randomUUID } from 'node:crypto'
import { createSocket, type RemoteInfo, type Socket } from 'node:dgram'
import { isIPv4 } from 'node:net'
import { basename } from 'node:path'
import { activeLanInterfaces, lanSubnets, onLan, type LanInterface, type LanSubnet } from './lan'
import { listenAdapterBroadcast } from '../adapter-broadcast'
import { inspectImageMetadata, isInlineImageMetadata } from '../../../shared/image-metadata'
import { NWT_MAX_INLINE_IMAGE_BYTES, type NwtEnableIssue, type NwtMessage, type NwtNotice, type NwtPeer, type NwtResult, type NwtView } from '../../../shared/nwt'
import { senderFeedback, vendorNotice } from './feedback'
import { downloadOfferedFile, inspectFileOffers } from './files'
import { consumeNudgeLimit } from '../../services/nudge-limit'
import { NwtPublisher, type NwtAttachment } from './publisher'
import { IPMSG, IPMSG_PORT, readIpmsg, textEncodingError, writeIpmsg, type IpmsgPacket } from './ipmsg'
import { nativePresenceId, NWT_DISCOVERY_PORT } from './native-discovery'

const MAX_TARGETS = 32
const MAX_DISCOVERED = 512
const PROBE_TIMEOUT_MS = 8000
const HISTORY_LIMIT = 200
const REFRESH_MS = 45000
const EXPIRY_MS = REFRESH_MS * 3
// The classic client broadcasts about every five minutes once startup finishes.
const NATIVE_EXPIRY_MS = 11 * 60_000

function closeSocket(socket: Socket | null): Promise<void> {
  return new Promise(resolve => {
    if (!socket) { resolve(); return }
    try { socket.close(() => resolve()) } catch { resolve() }
  })
}

/** Both IPMSG and classic discovery need a unicast socket, plus a receive-only
 * broadcast socket when pinned. Their port ownership must match on each OS. */
async function bindDiscovery(
  socket: Socket, port: number, address: string, adapter: LanInterface | undefined,
  receive: (data: Buffer, from: RemoteInfo) => void,
  failed: (err: NodeJS.ErrnoException) => void
): Promise<Socket | null> {
  socket.on('message', receive)
  await new Promise<void>((resolve, reject) => {
    const closed = () => reject(new Error('discovery-closed'))
    socket.once('close', closed)
    socket.once('error', reject)
    socket.bind(port, address, () => {
      socket.off('close', closed)
      socket.off('error', reject)
      socket.on('error', failed)
      resolve()
    })
  })
  if (!adapter) return null
  const listener = await listenAdapterBroadcast(socket.address().port, adapter, receive)
  listener?.on('error', failed)
  return listener ?? null
}

export function validNwtTarget(value: unknown): value is string {
  if (typeof value !== 'string' || !isIPv4(value)) return false
  const first = Number(value.split('.')[0])
  return first > 0 && first < 224
}

interface Options {
  history?: () => NwtHistory | undefined
  identity: () => { nick: string; host: string }
  changed: () => void
  onNudge?: () => void
  bindAddress?: string
  /** undefined = automatic, '' = configured adapter unavailable. */
  adapterAddress?: () => string | undefined
  port?: number
  nativePort?: number
  receiptTimeout?: number
  interfaces?: () => LanInterface[]
}

export class NwtSession {
  private publisher?: NwtPublisher
  private socket: Socket | null = null
  private broadcastSocket: Socket | null = null
  private adapter?: LanInterface
  private nativeSocket: Socket | null = null
  private nativeBroadcastSocket: Socket | null = null
  private nativeError?: NwtView['nativeDiscoveryError']
  private nativePeers = new Map<string, { id: string; seen: number; lastProbe: number }>()
  private listening = false
  private error: NwtView['error'] = ''
  private startupIssue?: NwtEnableIssue
  private subnets: LanSubnet[] = []
  private sequence = randomInt(1, 0x40000000)
  private targets = new Set<string>()
  private peers = new Map<string, NwtPeer & { deviceId?: string }>()
  private utf8 = new Set<string>()
  private probes = new Map<string, number>()
  private routedPeers = new Set<string>()
  private feedbackUntil = new Map<string, number>()
  private incomingNudges = new Map<string, number[]>()
  private messages: NwtMessage[] = []
  private offers = new Map<string, { packet: string; fileId: number }>()
  private downloads = new Map<string, AbortController>()
  private seen = new Map<string, { until: number; files: Map<number, string> }>()
  private pending = new Map<string, NodeJS.Timeout>()
  private refreshTimer?: NodeJS.Timeout
  private lifecycle = Promise.resolve()
  private readonly port: number

  constructor(private readonly opts: Options) { this.port = opts.port ?? IPMSG_PORT }

  enableIssue(): NwtEnableIssue | undefined { return this.startupIssue }

  isRunning(): boolean { return this.listening }

  snapshot(): NwtView {
    const now = Date.now()
    const peers: NwtPeer[] = []
    for (const { deviceId, ...peer } of this.peers.values()) {
      const native = this.nativePeers.get(peer.ip)
      if (!peer.online && native && native.id === deviceId && now - native.seen <= NATIVE_EXPIRY_MS) {
        peers.push({ ...peer, online: true, nativeOnly: true, seen: native.seen })
      } else peers.push(peer)
    }
    for (const [ip, native] of this.nativePeers) {
      if (!this.peers.has(ip) && now - native.seen <= NATIVE_EXPIRY_MS)
        peers.push({ ip, client: 'nwt', name: ip, group: '', online: true, nativeOnly: true, seen: native.seen })
    }
    return { targets: [...this.targets], running: this.listening, error: this.error,
      ...(this.nativeError ? { nativeDiscoveryError: this.nativeError } : {}),
      peers, messages: this.messages.map(m => ({ ...m, ...(m.file ? { file: { ...m.file } } : {}) })) }
  }

  isNativeOnly(ip: unknown): boolean {
    if (typeof ip !== 'string' || this.peers.get(ip)?.online) return false
    const native = this.nativePeers.get(ip)
    return !!native && Date.now() - native.seen <= NATIVE_EXPIRY_MS
  }

  setEnabled(enable: boolean): Promise<void> {
    this.lifecycle = this.lifecycle.then(() => enable ? this.start() : this.stop())
    return this.lifecycle
  }

  private isOtherHost(ip: string): boolean {
    if (this.opts.bindAddress) return ip !== this.opts.bindAddress
    if (ip.startsWith('127.')) return false
    return !this.interfaces().some(nic => nic.address === ip)
  }

  private interfaces(): LanInterface[] {
    return this.opts.interfaces?.() ?? (this.opts.bindAddress ? [] : activeLanInterfaces())
  }

  private discovered(ip: string): boolean {
    return this.peers.get(ip)?.client === 'nwt' && (onLan(ip, this.subnets) || this.routedPeers.has(ip))
  }

  private canContact(ip: string): boolean { return this.targets.has(ip) || this.discovered(ip) }

  /** Used only for addresses in a user-requested discovery run. */
  probe(ip: string): void {
    if (!this.listening || !validNwtTarget(ip) || !this.isOtherHost(ip)) return
    if (this.probes.size >= 2048) this.probes.delete(this.probes.keys().next().value as string)
    this.probes.set(ip, Date.now() + PROBE_TIMEOUT_MS)
    this.announce(ip, IPMSG.entry)
  }

  replaceTargets(items: string[]): void {
    const next = new Set(items.filter(ip => validNwtTarget(ip) && this.isOtherHost(ip)).slice(0, MAX_TARGETS))
    for (const ip of this.targets) {
      if (next.has(ip) || this.discovered(ip)) continue
      void this.transmit(ip, IPMSG.exit, '')
      this.peers.delete(ip)
      this.incomingNudges.delete(ip)
      this.utf8.delete(ip)
      for (const m of this.messages.filter(m => m.ip === ip)) this.retire(m)
      this.messages = this.messages.filter(m => m.ip !== ip)
      for (const key of this.seen.keys()) if (key.startsWith(ip + '/')) this.seen.delete(key)
    }
    const added = [...next].filter(ip => !this.targets.has(ip))
    this.targets = next
    for (const ip of added) this.announce(ip, IPMSG.entry)
    this.opts.changed()
  }

  changeTarget(ip: unknown, add: boolean): NwtResult {
    if (!validNwtTarget(ip) || (add && !this.isOtherHost(ip))) return 'invalid-target'
    if (add && this.targets.size >= MAX_TARGETS && !this.targets.has(ip)) return 'too-many'
    this.replaceTargets(add ? [...this.targets, ip] : [...this.targets].filter(t => t !== ip))
    return 'ok'
  }

  refresh(): void {
    if (!this.listening) return
    const interfaces = this.interfaces()
    const adapter = this.adapter
    if (adapter && (this.opts.adapterAddress?.() !== adapter.address ||
        !interfaces.some(n => n.address === adapter.address && n.netmask === adapter.netmask))) {
      if (this.socket) this.socketFailure(this.socket, new Error('adapter-unavailable'))
      return
    }
    this.subnets = lanSubnets(adapter ? [adapter] : interfaces)
    const destinations = new Set([...this.targets, ...this.routedPeers])
    for (const [ip, until] of this.probes) if (until <= Date.now()) this.probes.delete(ip)
    for (const subnet of this.subnets) if (subnet.broadcast) destinations.add(subnet.broadcast)
    for (const ip of destinations) this.announce(ip, IPMSG.entry)
    for (const peer of this.peers.values()) if (Date.now() - peer.seen > EXPIRY_MS) peer.online = false
    for (const [ip, native] of this.nativePeers)
      if (Date.now() - native.seen > NATIVE_EXPIRY_MS || !onLan(ip, this.subnets)) this.nativePeers.delete(ip)
    if (this.nativeError && !this.nativeSocket) void this.listenNative()
    this.opts.changed()
  }

  private async closeNative(): Promise<void> {
    const { nativeSocket, nativeBroadcastSocket } = this
    this.nativeSocket = this.nativeBroadcastSocket = null
    await Promise.all([closeSocket(nativeSocket), closeSocket(nativeBroadcastSocket)])
  }

  private async listenNative(): Promise<void> {
    // Classic presence and IPMSG must listen on the same adapter. A wildcard
    // 9011 socket also sees unicast beacons destined for other interfaces.
    const port = this.opts.nativePort ?? NWT_DISCOVERY_PORT
    const socket = createSocket({ type: 'udp4', reuseAddr: !!this.adapter && process.platform !== 'linux' })
    this.nativeSocket = socket
    const receive = (data: Buffer, from: RemoteInfo) => {
      const ip = from.address
      if (this.nativeSocket !== socket || !this.listening || from.port !== port || !validNwtTarget(ip) || !onLan(ip, this.subnets)) return
      const id = nativePresenceId(data)
      if (!id) return
      const previous = this.nativePeers.get(ip)
      if (!previous && this.nativePeers.size >= MAX_DISCOVERED) return
      const now = Date.now()
      const probe = !this.peers.get(ip)?.online && (!previous || now - previous.lastProbe >= REFRESH_MS)
      this.nativePeers.set(ip, { id, seen: now, lastProbe: probe ? now : previous?.lastProbe ?? 0 })
      if (probe) this.announce(ip, IPMSG.entry)
      if (!previous || previous.id !== id || now - previous.seen > NATIVE_EXPIRY_MS) this.opts.changed()
    }
    const failed = async (err: NodeJS.ErrnoException) => {
      if (this.nativeSocket !== socket) return
      this.nativeError = err.code === 'EADDRINUSE' ? 'port-busy' : 'network'
      await this.closeNative()
      this.opts.changed()
    }
    try {
      const bind = this.adapter?.address ?? this.opts.bindAddress ?? '0.0.0.0'
      const listener = await bindDiscovery(socket, port, bind, this.adapter, receive, failed)
      if (this.nativeSocket !== socket) return closeSocket(listener)
      this.nativeBroadcastSocket = listener
      if (this.nativeError) { this.nativeError = undefined; this.opts.changed() }
    } catch (err) {
      await failed(err as NodeJS.ErrnoException)
    }
  }

  private socketFailure(socket: Socket, error: NodeJS.ErrnoException, startup?: { issue?: NwtEnableIssue }): void {
    if (this.socket !== socket) return
    const issue = error.code === 'EADDRINUSE' ? 'udp-2425-busy' : 'compat-start-failed'
    this.error = issue === 'udp-2425-busy' ? 'port-busy' : 'network'
    this.startupIssue = issue
    if (!this.listening) {
      startup && (startup.issue ??= issue)
      void closeSocket(socket)
      return
    }
    this.socket = null
    this.listening = false
    this.lifecycle = this.lifecycle.then(async () => {
      await this.disconnected()
      await closeSocket(socket)
      this.opts.changed()
    })
  }

  private async start(): Promise<void> {
    if (this.listening) return
    this.error = ''
    this.startupIssue = undefined
    const selected = this.opts.adapterAddress?.()
    const nic = selected ? this.interfaces().find(n => n.address === selected) : undefined
    this.adapter = nic && { address: nic.address, netmask: nic.netmask }
    if (selected !== undefined && !this.adapter) {
      this.error = 'network'
      this.startupIssue = 'compat-start-failed'
      this.opts.changed()
      return
    }
    const bind = this.adapter?.address ?? this.opts.bindAddress ?? '0.0.0.0'
    const socket = createSocket({ type: 'udp4', reuseAddr: !!this.adapter && process.platform !== 'linux' })
    this.socket = socket
    const receive = (bytes: Buffer, from: RemoteInfo) => {
      if (!this.listening || this.socket !== socket || from.port !== this.port || !validNwtTarget(from.address)) return
      const ip = from.address
      if (this.targets.has(ip) || onLan(ip, this.subnets) || this.routedPeers.has(ip) || (this.probes.get(ip) ?? 0) > Date.now()) {
        this.receive(ip, bytes)
      }
    }
    const startupFailure: { issue?: NwtEnableIssue } = {}
    let issue: NwtEnableIssue | undefined
    let publisher: NwtPublisher | undefined
    try {
      this.broadcastSocket = await bindDiscovery(socket, this.port, bind, this.adapter, receive,
        error => this.socketFailure(socket, error, startupFailure))
    } catch (error) {
      issue = (error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'udp-2425-busy' : 'compat-start-failed'
    }
    if (!issue) {
      await this.listenNative()
      if (startupFailure.issue) issue = startupFailure.issue
      else if (this.nativeError) issue = this.nativeError === 'port-busy' ? 'udp-9011-busy' : 'compat-start-failed'
    }
    if (!issue) {
      publisher = new NwtPublisher(this.port, bind)
      try {
        await publisher.listen()
      } catch (error) {
        issue = (error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'tcp-2425-busy' : 'compat-start-failed'
        await publisher.stopListening()
        publisher = undefined
      }
      if (startupFailure.issue) issue = startupFailure.issue
    }
    if (issue) {
      this.error = issue === 'compat-start-failed' ? 'network' : 'port-busy'
      this.startupIssue = issue
      this.socket = null
      if (publisher) await publisher.stopListening()
      await Promise.all([this.closeNative(), closeSocket(socket), closeSocket(this.broadcastSocket)])
      this.broadcastSocket = null
      this.opts.changed()
      return
    }
    try { socket.setBroadcast(true) } catch { /* Unicast discovery is still available. */ }
    this.publisher = publisher
    this.listening = true
    this.refreshTimer = setInterval(() => this.refresh(), REFRESH_MS)
    this.refresh()
  }

  private async disconnected(): Promise<void> {
    this.listening = false
    const closedNative = this.closeNative()
    this.nativeError = undefined
    this.nativePeers.clear()
    const publisherClose = this.publisher?.close() ?? Promise.resolve()
    this.publisher = undefined
    clearInterval(this.refreshTimer)
    this.utf8.clear()
    this.probes.clear()
    this.incomingNudges.clear()
    this.feedbackUntil.clear()
    for (const peer of this.peers.values()) peer.online = false
    for (const m of this.messages) if (m.state === 'pending') { m.state = 'unconfirmed'; this.opts.history?.()?.update(m) }
    for (const timer of this.pending.values()) clearTimeout(timer)
    this.pending.clear()
    for (const transfer of this.downloads.values()) transfer.abort()
    await publisherClose
    await Promise.all([closedNative, closeSocket(this.broadcastSocket)])
    this.broadcastSocket = null
  }

  private async stop(): Promise<void> {
    const socket = this.socket
    const recipients = new Set([...this.targets, ...this.peers.keys()])
    const exits = [...recipients].filter(ip => this.canContact(ip)).map(ip => this.transmit(ip, IPMSG.exit, ''))
    const closedNative = this.disconnected()
    this.socket = null
    this.error = ''
    this.startupIssue = undefined
    await Promise.all(exits)
    await Promise.all([closedNative, closeSocket(socket)])
    this.opts.changed()
  }

  private number(): string { return String(++this.sequence) }

  private transmit(ip: string, command: number, body: string, number = this.number(), group?: string): Promise<boolean> {
    const socket = this.socket
    if (!socket || !this.listening) return Promise.resolve(false)
    const bytes = writeIpmsg(number, 'teahouse', this.opts.identity().host, command, body, group)
    return new Promise(resolve => { socket.send(bytes, this.port, ip, err => resolve(!err)) })
  }

  private announce(ip: string, command: number): void {
    const nick = this.opts.identity().nick.replace(/[\x00-\x1f]/g, ' ').slice(0, 64) || 'Teahouse'
    void this.transmit(ip, command, nick, undefined, 'Teahouse')
  }

  private append(m: NwtMessage): void {
    if (this.messages.length >= HISTORY_LIMIT) {
      this.retire(this.messages[0])
      this.messages.shift()
    }
    const contact = this.peers.get(m.ip) ?? { ip: m.ip, name: m.ip, group: '', online: false, client: 'ipmsg' as const, seen: 0 }
    this.opts.history?.()?.contact(contact)
    this.opts.history?.()?.add(m)
    this.messages.push(m)
  }

  private retire(m: NwtMessage): void {
    const id = m.id
    this.clearPending(id)
    if (id.startsWith('out/')) this.publisher?.remove(id.split('/')[2], 'expired')
    this.offers.delete(id)
    this.downloads.get(id)?.abort()
    if (m.state === 'pending') m.state = 'unconfirmed'
    if (m.file && ['offered', 'waiting', 'saving', 'declining', 'failed'].includes(m.file.state)) m.file.state = 'expired'
    this.opts.history?.()?.update(m)
  }

  async saveFile(id: unknown, choose: (name: string) => Promise<string | null>, keepBoth = false): Promise<NwtResult> {
    if (!this.listening || typeof id !== 'string') return 'disabled'
    const offer = this.offers.get(id)
    const message = this.messages.find(m => m.id === id)
    const file = message?.file
    if (!offer || !message || !file || this.downloads.has(id) || !['offered', 'failed'].includes(file.state)) return 'disabled'
    const controller = new AbortController()
    this.downloads.set(id, controller)
    let savedPath: string | undefined
    file.state = 'saving'
    this.opts.history?.()?.update(message!)
    this.opts.changed()
    try {
      const destination = await choose(file.name)
      if (!destination || controller.signal.aborted) { if (file.state === 'saving') file.state = 'offered'; return 'ok' }
      const body = `${BigInt(offer.packet).toString(16)}:${offer.fileId.toString(16)}:0:`
      const request = writeIpmsg(this.number(), 'teahouse', this.opts.identity().host, IPMSG.getFile, body)
      savedPath = await downloadOfferedFile(message.ip, this.port, request, file.size, destination, controller.signal, keepBoth, this.adapter?.address)
      file.state = 'saved'
      file.name = basename(savedPath)
      return 'ok'
    } catch {
      if (controller.signal.aborted && file.state !== 'saving') return 'ok'
      file.state = 'failed'
      return 'network'
    } finally { this.downloads.delete(id); this.opts.history?.()?.update(message, savedPath); this.opts.changed() }
  }

  private rejectOffer(ip: string, packet: string, ids: number[]): Promise<boolean> {
    if (this.peers.get(ip)?.client !== 'nwt') return this.transmit(ip, IPMSG.releaseFiles, packet)
    // The classic receiver's native Reject button sends command 230 for each file.
    return Promise.all(ids.map(id => this.transmit(ip, IPMSG.vendorDecline, packet + id + ':'))).then(sent => sent.every(Boolean))
  }

  async declineFile(id: unknown): Promise<NwtResult> {
    if (!this.listening || typeof id !== 'string') return 'disabled'
    const offer = this.offers.get(id)
    const message = this.messages.find(m => m.id === id)
    if (!offer || !message || !message.file || !['offered', 'failed'].includes(message.file.state)) return 'disabled'
    const batch = this.messages.filter(m => m.ip === message.ip && this.offers.get(m.id)?.packet === offer.packet)
    if (batch.some(m => this.downloads.has(m.id))) return 'disabled'
    const pending = batch.filter(m => m.file && ['offered', 'failed'].includes(m.file.state))
    const previous = pending.map(m => m.file!.state)
    for (const m of pending) { m.file!.state = 'declining'; this.opts.history?.()?.update(m) }
    this.opts.changed()
    const ok = await this.rejectOffer(message.ip, offer.packet, pending.map(m => this.offers.get(m.id)!.fileId))
    pending.forEach((m, i) => { m.file!.state = ok ? 'declined' : previous[i]; this.opts.history?.()?.update(m) })
    this.opts.changed()
    return ok ? 'ok' : 'network'
  }

  async cancelFile(id: unknown): Promise<NwtResult> {
    if (!this.listening || typeof id !== 'string') return 'disabled'
    const message = this.messages.find(m => m.id === id && m.file?.state === 'waiting')
    if (!message || this.peers.get(message.ip)?.client !== 'nwt') return 'disabled'
    const packet = id.split('/')[2]
    if (!this.publisher?.revoke(message.ip, packet, 'cancelled')) return 'disabled'
    return await this.transmit(message.ip, IPMSG.vendorCancel, packet + '0:') ? 'ok' : 'network'
  }

  private clearPending(id: string): void { clearTimeout(this.pending.get(id)); this.pending.delete(id) }

  async send(ip: unknown, text: unknown): Promise<NwtResult> {
    if (!this.listening) return 'disabled'
    if (this.isNativeOnly(ip)) return 'native-only'
    if (!validNwtTarget(ip) || !this.canContact(ip)) return 'invalid-target'
    const utf8 = this.utf8.has(ip)
    if (typeof text !== 'string') return 'invalid-text'
    const error = textEncodingError(text, utf8)
    if (error) return error
    return this.sendMessage(ip, text, this.number())
  }

  canSendImage(target: unknown): boolean {
    return this.listening && validNwtTarget(target) && this.canContact(target) &&
      this.peers.get(target)?.online === true && !this.isNativeOnly(target)
  }

  async offerImageBytes(target: unknown, value: unknown): Promise<NwtResult> {
    if (!this.canSendImage(target)) return 'file-unavailable'
    if (!(value instanceof ArrayBuffer) || !value.byteLength || value.byteLength > NWT_MAX_INLINE_IMAGE_BYTES) return 'image-unavailable'
    const bytes = new Uint8Array(value)
    const meta = inspectImageMetadata(bytes)
    if (!isInlineImageMetadata(meta) || meta.format !== 'png' || meta.animated) return 'image-unavailable'
    // IP Messenger serves screenshots as one-time file attachments. Keep a private copy until pickup.
    return this.offerAttachment(target, { name: `screenshot-${Date.now()}.png`, bytes: Buffer.from(bytes) })
  }

  offerFile(ip: unknown, path: string): Promise<NwtResult> {
    return this.offerAttachment(ip, path)
  }

  private async offerAttachment(ip: unknown, attachment: NwtAttachment): Promise<NwtResult> {
    if (!this.listening) return 'disabled'
    if (this.isNativeOnly(ip)) return 'native-only'
    if (!validNwtTarget(ip) || !this.canContact(ip)) return 'invalid-target'
    const publisher = this.publisher
    if (!publisher) return 'disabled'
    const number = this.number()
    const id = `out/${ip}/${number}`
    try {
      const { name, size, extension } = await publisher.offer(ip, number, attachment, this.utf8.has(ip), state => {
        const message = this.messages.find(m => m.id === id)
        if (message?.file) { message.file.state = state; this.opts.history?.()?.update(message); this.opts.changed() }
      })
      if (!this.listening || this.publisher !== publisher || !this.canContact(ip)) { publisher.remove(number, 'expired'); return 'disabled' }
      if (this.isNativeOnly(ip)) { publisher.remove(number, 'expired'); return 'native-only' }
      if (typeof attachment !== 'string' && !this.canSendImage(ip)) { publisher.remove(number, 'expired'); return 'file-unavailable' }
      const result = await this.sendMessage(ip, '', number, { name, size, state: 'waiting' }, extension)
      if (result !== 'ok') publisher.remove(number, 'failed')
      return result
    } catch (e) {
      publisher.remove(number, 'failed')
      if (e instanceof Error && e.message === 'encoding') return 'encoding'
      if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') return 'file-port-busy'
      if (e instanceof Error && e.message === 'offer-limit') return 'offer-limit'
      return 'file-unavailable'
    }
  }

  private async sendMessage(ip: string, text: string, number: string, file?: NwtMessage['file'], extension?: string): Promise<NwtResult> {
    const id = `out/${ip}/${number}`
    const m: NwtMessage = { id, ip, text, at: Date.now(), state: 'pending', ...(file ? { file } : {}) }
    this.append(m)
    this.pending.set(id, setTimeout(() => {
      this.pending.delete(id)
      if (m.state === 'pending') { m.state = 'unconfirmed'; this.opts.history?.()?.update(m); this.opts.changed() }
    }, this.opts.receiptTimeout ?? 5000))
    this.opts.changed()
    const command = IPMSG.message | IPMSG.check | (this.utf8.has(ip) ? IPMSG.utf8 : 0) | (file ? IPMSG.file : 0)
    if (await this.transmit(ip, command, text, number, extension)) return 'ok'
    this.clearPending(id)
    if (m.state === 'pending') { m.state = 'failed'; this.opts.history?.()?.update(m) }
    this.opts.changed()
    return 'network'
  }

  private receive(ip: string, data: Buffer): void {
    const packet = readIpmsg(data)
    if (!packet) return
    const mode = packet.command & 0xff
    const presence = mode === IPMSG.entry || mode === IPMSG.answer
    const isNwt = packet.version.toLowerCase() === '1@shiyeline' || packet.version === '5@shiyeline'
    const existing = this.peers.get(ip)
    const knownNative = isNwt && this.isNativeOnly(ip)
    if (!this.targets.has(ip) && !existing) {
      if (knownNative && mode === IPMSG.exit) { this.nativePeers.delete(ip); this.opts.changed(); return }
      if (!isNwt || !(presence || (knownNative && mode === IPMSG.message))) return
      if (this.peers.size >= MAX_DISCOVERED + this.targets.size) {
        const stale = [...this.peers.values()].find(peer => !peer.online && !this.targets.has(peer.ip) &&
          !this.messages.some(m => m.ip === peer.ip))
        if (!stale) return
        this.peers.delete(stale.ip)
        this.utf8.delete(stale.ip)
        this.routedPeers.delete(stale.ip)
        this.incomingNudges.delete(stale.ip)
      }
    }
    if (!this.targets.has(ip) && !isNwt) return
    const client = isNwt ? 'nwt' : 'ipmsg'
    if (presence) {
      if (isNwt && (this.probes.get(ip) ?? 0) > Date.now() && !onLan(ip, this.subnets)) this.routedPeers.add(ip)
      this.probes.delete(ip)
      this.peers.set(ip, { ip, client, name: packet.body.slice(0, 128) || packet.user || ip, group: packet.group.slice(0, 128),
        deviceId: packet.deviceId, online: true, seen: Date.now() })
      this.opts.history?.()?.contact(this.peers.get(ip)!)
      if (packet.command & (IPMSG.supportsUtf8 | IPMSG.utf8)) this.utf8.add(ip)
      else this.utf8.delete(ip)
      if (mode === IPMSG.entry) this.announce(ip, IPMSG.answer)
    } else if (mode === IPMSG.exit) {
      const peer = this.peers.get(ip)
      if (peer) peer.online = false
      this.nativePeers.delete(ip)
      this.utf8.delete(ip)
    } else if (mode === IPMSG.receipt) {
      const id = `out/${ip}/${packet.body}`
      const m = this.messages.find(item => item.id === id)
      if (!m || (m.state !== 'pending' && m.state !== 'unconfirmed')) return
      this.clearPending(id)
      m.state = 'acknowledged'
      this.opts.history?.()?.update(m)
    } else if (mode === IPMSG.vendorCancel && isNwt) {
      const matching = this.messages.filter(m => {
        const offer = this.offers.get(m.id)
        return m.ip === ip && offer && packet.body === offer.packet + offer.fileId + ':'
      })
      const message = matching.length === 1 ? matching[0] : undefined
      if (!message?.file || !['offered', 'saving', 'failed'].includes(message.file.state)) return
      message.file.state = 'cancelled'
      this.opts.history?.()?.update(message)
      this.downloads.get(message.id)?.abort()
    } else if (mode === IPMSG.releaseFiles || mode === IPMSG.vendorDecline) {
      let number: string | undefined
      if (mode === IPMSG.releaseFiles && /^\d{1,20}$/.test(packet.body)) number = packet.body
      if (mode === IPMSG.vendorDecline && isNwt) {
        // We offer one file with ID zero. Both frames of a classic rejection identify the same offer.
        if (packet.version === '5@shiyeline') {
          if (/^[\da-f]{1,16}$/i.test(packet.body) && packet.group === '0') number = BigInt('0x' + packet.body).toString()
        } else number = /^(\d{1,20})0:$/.exec(packet.body)?.[1]
      }
      if (number) this.publisher?.revoke(ip, number, 'declined')
      return
    } else if (mode === IPMSG.message) {
      this.receiveMessage(ip, packet, isNwt && (existing?.client === 'nwt' || knownNative))
      return
    } else return
    this.opts.changed()
  }

  private receiveMessage(ip: string, packet: IpmsgPacket, vendor: boolean): void {
    const command = packet.command
    if (command & (IPMSG.multicast | IPMSG.broadcast) || packet.body.length > 4096) return
    const auto = !!(command & IPMSG.autoReply)
    const protectedMessage = !!(command & (IPMSG.encrypted | IPMSG.secret | IPMSG.password))
    if (protectedMessage && (!vendor || auto)) return
    const offer = !protectedMessage && command & IPMSG.file ? inspectFileOffers(packet.group) : undefined
    if (offer ? !offer.ids.length : !packet.body) return
    const notice = protectedMessage ? 'protected' : offer && !offer.complete ? 'attachment'
      : !offer && vendor && !auto ? vendorNotice(packet.body) : undefined

    // A receipt only acknowledges the envelope. Repeat machine responses on retransmission.
    if (!auto && command & IPMSG.check) void this.transmit(ip, IPMSG.receipt, packet.number)
    if (!auto && notice === 'attachment' && offer) void this.rejectOffer(ip, packet.number, offer.ids)
    if (notice === 'protected' && command & (IPMSG.secret | IPMSG.password)) void this.transmit(ip, IPMSG.discard, packet.number)

    const key = `${ip}/${packet.user}/${packet.host}/${packet.number}`
    const now = Date.now()
    for (const [old, entry] of this.seen) if (entry.until < now) this.seen.delete(old)
    const previous = this.seen.get(key)
    if (previous) {
      if (offer?.complete && !auto) {
        const declined = offer.ids.filter(id => this.messages.some(m => m.id === previous.files.get(id) && m.file?.state === 'declined'))
        if (declined.length) void this.rejectOffer(ip, packet.number, declined)
      }
      return
    }
    if (this.seen.size >= 2048) this.seen.delete(this.seen.keys().next().value as string)
    const files = new Map<number, string>()
    this.seen.set(key, { until: now + 120000, files })
    const old = this.peers.get(ip)
    this.peers.set(ip, { ip, deviceId: old?.deviceId ?? (vendor ? this.nativePeers.get(ip)?.id : undefined),
      client: vendor ? 'nwt' : old?.client ?? (packet.version === '1@shiyeline' ? 'nwt' : 'ipmsg'),
      name: old?.name || packet.user || ip, group: old?.group || '', online: true, seen: now })
    if (packet.body || notice) this.append({ id: `in/${key}`, ip, text: protectedMessage ? '' : packet.body, at: now,
      state: 'received', ...(notice ? { notice } : {}) })
    if (notice === 'nudge' && consumeNudgeLimit(this.incomingNudges, ip, now).ok && !this.opts.history?.()?.isMuted(ip)) this.opts.onNudge?.()
    if (notice && !auto) this.feedback(ip, notice, now)
    for (const file of offer?.complete ? offer.files : []) {
      const id = `file/${key}/${file.id}/${randomUUID()}`
      files.set(file.id, id)
      this.append({ id, ip, text: '', at: now, state: 'received', file: { name: file.name, size: file.size, state: 'offered' } })
      this.offers.set(id, { packet: packet.number, fileId: file.id })
    }
    this.opts.changed()
  }

  private feedback(ip: string, kind: NwtNotice, now: number): void {
    const key = ip + '/' + kind
    for (const [other, until] of this.feedbackUntil) if (until <= now) this.feedbackUntil.delete(other)
    if (this.feedbackUntil.has(key)) return
    this.feedbackUntil.set(key, now + 10000)
    void this.transmit(ip, IPMSG.message | IPMSG.autoReply, senderFeedback[kind])
  }
}
