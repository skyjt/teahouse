import { randomInt } from 'node:crypto'
import { createSocket, type Socket } from 'node:dgram'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import type { NwtMessage, NwtPeer, NwtResult, NwtView } from '../../../shared/nwt'
import { downloadOfferedFile, readFileOffers, type OfferedFile } from './files'
import { NwtPublisher } from './publisher'
import { IPMSG, IPMSG_PORT, readIpmsg, textEncodingError, writeIpmsg } from './ipmsg'

const MAX_TARGETS = 32
const HISTORY_LIMIT = 200
const REFRESH_MS = 45000
const EXPIRY_MS = REFRESH_MS * 3

export function validNwtTarget(value: unknown): value is string {
  if (typeof value !== 'string' || !isIPv4(value)) return false
  const first = Number(value.split('.')[0])
  return first > 0 && first < 224
}

interface Options {
  identity: () => { nick: string; host: string }
  changed: () => void
  bindAddress?: string
  port?: number
  receiptTimeout?: number
}

export class NwtSession {
  private publisher?: NwtPublisher
  private socket: Socket | null = null
  private listening = false
  private error: NwtView['error'] = ''
  private sequence = randomInt(1, 0x40000000)
  private targets = new Set<string>()
  private peers = new Map<string, NwtPeer>()
  private utf8 = new Set<string>()
  private messages: NwtMessage[] = []
  private offers = new Map<string, { packet: string; fileId: number }>()
  private downloads = new Map<string, AbortController>()
  private seen = new Map<string, number>()
  private pending = new Map<string, NodeJS.Timeout>()
  private refreshTimer?: NodeJS.Timeout
  private lifecycle = Promise.resolve()
  private readonly port: number

  constructor(private readonly opts: Options) { this.port = opts.port ?? IPMSG_PORT }

  snapshot(): NwtView {
    return { targets: [...this.targets], running: this.listening, error: this.error,
      peers: [...this.peers.values()].map(p => ({ ...p })), messages: this.messages.map(m => ({ ...m, ...(m.file ? { file: { ...m.file } } : {}) })) }
  }

  setEnabled(enable: boolean): Promise<void> {
    this.lifecycle = this.lifecycle.then(() => enable ? this.start() : this.stop())
    return this.lifecycle
  }

  private isOtherHost(ip: string): boolean {
    if (this.opts.bindAddress) return ip !== this.opts.bindAddress
    if (ip.startsWith('127.')) return false
    return !Object.values(networkInterfaces()).some(list => list?.some(nic => nic.address === ip))
  }

  replaceTargets(items: string[]): void {
    const next = new Set(items.filter(ip => validNwtTarget(ip) && this.isOtherHost(ip)).slice(0, MAX_TARGETS))
    for (const ip of this.targets) {
      if (next.has(ip)) continue
      void this.transmit(ip, IPMSG.exit, '')
      this.peers.delete(ip)
      this.utf8.delete(ip)
      for (const m of this.messages.filter(m => m.ip === ip)) this.forget(m.id)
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
    for (const ip of this.targets) this.announce(ip, IPMSG.entry)
    for (const peer of this.peers.values()) if (Date.now() - peer.seen > EXPIRY_MS) peer.online = false
    this.opts.changed()
  }

  private async start(): Promise<void> {
    if (this.listening) return
    this.error = ''
    const socket = createSocket('udp4')
    this.socket = socket
    socket.on('message', (bytes, from) => {
      if (this.socket === socket && from.port === this.port && this.targets.has(from.address)) this.receive(from.address, bytes)
    })
    const ready = await new Promise<boolean>(resolve => {
      socket.on('error', (err: NodeJS.ErrnoException) => {
        if (this.socket === socket) {
          this.error = err.code === 'EADDRINUSE' ? 'port-busy' : 'network'
          this.disconnected()
          this.socket = null
          try { socket.close() } catch { /* Bind failed before the handle was opened. */ }
          this.opts.changed()
        }
        resolve(false)
      })
      socket.bind(this.port, this.opts.bindAddress ?? '0.0.0.0', () => resolve(true))
    })
    if (!ready || this.socket !== socket) return
    this.listening = true
    this.refreshTimer = setInterval(() => this.refresh(), REFRESH_MS)
    this.refresh()
  }

  private disconnected(): void {
    this.listening = false
    this.publisher?.close()
    this.publisher = undefined
    clearInterval(this.refreshTimer)
    this.utf8.clear()
    for (const peer of this.peers.values()) peer.online = false
    for (const m of this.messages) if (m.state === 'pending') m.state = 'unconfirmed'
    for (const timer of this.pending.values()) clearTimeout(timer)
    this.pending.clear()
    for (const transfer of this.downloads.values()) transfer.abort()
  }

  private async stop(): Promise<void> {
    const socket = this.socket
    const exits = [...this.targets].map(ip => this.transmit(ip, IPMSG.exit, ''))
    this.disconnected()
    this.socket = null
    this.error = ''
    await Promise.all(exits)
    if (socket) await new Promise<void>(resolve => { try { socket.close(() => resolve()) } catch { resolve() } })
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
    if (this.messages.length >= HISTORY_LIMIT) this.forget(this.messages.shift()!.id)
    this.messages.push(m)
  }

  private forget(id: string): void {
    this.clearPending(id)
    if (id.startsWith('out/')) this.publisher?.remove(id.split('/')[2], 'expired')
    this.offers.delete(id)
    this.downloads.get(id)?.abort()
  }

  async saveFile(id: unknown, choose: (name: string) => Promise<string | null>): Promise<NwtResult> {
    if (!this.listening || typeof id !== 'string') return 'disabled'
    const offer = this.offers.get(id)
    const message = this.messages.find(m => m.id === id)
    const file = message?.file
    if (!offer || !message || !file || this.downloads.has(id) || file.state === 'saved') return 'disabled'
    const controller = new AbortController()
    this.downloads.set(id, controller)
    file.state = 'saving'
    this.opts.changed()
    try {
      const destination = await choose(file.name)
      if (!destination || controller.signal.aborted) { file.state = 'offered'; return 'ok' }
      const body = `${BigInt(offer.packet).toString(16)}:${offer.fileId.toString(16)}:0:`
      const request = writeIpmsg(this.number(), 'teahouse', this.opts.identity().host, IPMSG.getFile, body)
      await downloadOfferedFile(message.ip, this.port, request, file.size, destination, controller.signal)
      file.state = 'saved'
      return 'ok'
    } catch {
      file.state = 'failed'
      return 'network'
    } finally { this.downloads.delete(id); this.opts.changed() }
  }

  private clearPending(id: string): void { clearTimeout(this.pending.get(id)); this.pending.delete(id) }

  async send(ip: unknown, text: unknown): Promise<NwtResult> {
    if (!this.listening) return 'disabled'
    if (!validNwtTarget(ip) || !this.targets.has(ip)) return 'invalid-target'
    const utf8 = this.utf8.has(ip)
    if (typeof text !== 'string') return 'invalid-text'
    const error = textEncodingError(text, utf8)
    if (error) return error
    return this.sendMessage(ip, text, this.number())
  }

  async offerFile(ip: unknown, path: string): Promise<NwtResult> {
    if (!this.listening) return 'disabled'
    if (!validNwtTarget(ip) || !this.targets.has(ip)) return 'invalid-target'
    const publisher = this.publisher ??= new NwtPublisher(this.port, this.opts.bindAddress ?? '0.0.0.0')
    const number = this.number()
    const id = `out/${ip}/${number}`
    try {
      const { name, size, extension } = await publisher.offer(ip, number, path, this.utf8.has(ip), state => {
        const message = this.messages.find(m => m.id === id)
        if (message?.file) { message.file.state = state; this.opts.changed() }
      })
      if (!this.listening || this.publisher !== publisher || !this.targets.has(ip)) { publisher.remove(number, 'expired'); return 'disabled' }
      const result = await this.sendMessage(ip, '', number, { name, size, state: 'waiting' }, extension)
      if (result !== 'ok') publisher.remove(number, 'failed')
      return result
    } catch (e) {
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
      if (m.state === 'pending') { m.state = 'unconfirmed'; this.opts.changed() }
    }, this.opts.receiptTimeout ?? 5000))
    this.opts.changed()
    const command = IPMSG.message | IPMSG.check | (this.utf8.has(ip) ? IPMSG.utf8 : 0) | (file ? IPMSG.file : 0)
    if (await this.transmit(ip, command, text, number, extension)) return 'ok'
    this.clearPending(id)
    if (m.state === 'pending') m.state = 'failed'
    this.opts.changed()
    return 'network'
  }

  private receive(ip: string, data: Buffer): void {
    const packet = readIpmsg(data)
    if (!packet) return
    const mode = packet.command & 0xff
    if (mode === IPMSG.entry || mode === IPMSG.answer) {
      this.peers.set(ip, { ip, name: packet.body.slice(0, 128) || packet.user || ip, group: packet.group.slice(0, 128), online: true, seen: Date.now() })
      if (packet.command & (IPMSG.supportsUtf8 | IPMSG.utf8)) this.utf8.add(ip)
      else this.utf8.delete(ip)
      if (mode === IPMSG.entry) this.announce(ip, IPMSG.answer)
    } else if (mode === IPMSG.exit) {
      const peer = this.peers.get(ip)
      if (peer) peer.online = false
      this.utf8.delete(ip)
    } else if (mode === IPMSG.receipt) {
      const id = `out/${ip}/${packet.body}`
      const m = this.messages.find(item => item.id === id)
      if (!m || (m.state !== 'pending' && m.state !== 'unconfirmed')) return
      this.clearPending(id)
      m.state = 'acknowledged'
    } else if (mode === IPMSG.message) {
      if (packet.command & (IPMSG.encrypted | IPMSG.secret | IPMSG.password | IPMSG.multicast | IPMSG.broadcast) || packet.body.length > 4096) return
      const hasFiles = !!(packet.command & IPMSG.file)
      const files: OfferedFile[] = hasFiles ? readFileOffers(packet.group) : []
      if (hasFiles ? !files.length : !packet.body) return
      if (packet.command & IPMSG.check) void this.transmit(ip, IPMSG.receipt, packet.number)
      const key = `${ip}/${packet.user}/${packet.host}/${packet.number}`
      const now = Date.now()
      for (const [old, until] of this.seen) if (until < now) this.seen.delete(old)
      if (this.seen.has(key)) return
      if (this.seen.size >= 2048) this.seen.delete(this.seen.keys().next().value as string)
      this.seen.set(key, now + 120000)
      const old = this.peers.get(ip)
      this.peers.set(ip, { ip, name: old?.name || packet.user || ip, group: old?.group || '', online: true, seen: now })
      if (packet.body) this.append({ id: `in/${key}`, ip, text: packet.body, at: now, state: 'received' })
      for (const file of files) {
        const id = `file/${key}/${file.id}`
        this.append({ id, ip, text: '', at: now, state: 'received', file: { name: file.name, size: file.size, state: 'offered' } })
        this.offers.set(id, { packet: packet.number, fileId: file.id })
      }
    } else return
    this.opts.changed()
  }
}
