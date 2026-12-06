import { constants } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { createServer, type Server, type Socket } from 'node:net'
import { basename } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { sanitizeRelPath } from '../../util/sanitize'
import { IPMSG, readIpmsg, textEncodingError } from './ipmsg'

type OfferState = 'served' | 'expired' | 'failed' | 'declined' | 'cancelled'
interface Share {
  ip: string
  handle: FileHandle
  size: number
  mtime: number
  timeout: NodeJS.Timeout
  socket?: Socket
  changed: (state: OfferState) => void
}

// An offer authorizes one selected peer to fetch one already-opened regular file.
export class NwtPublisher {
  private server?: Server
  private ready?: Promise<void>
  private closed = false
  private shares = new Map<string, Share>()
  private connections = new Set<Socket>()

  constructor(private readonly port: number, private readonly address: string) {}

  listen(): Promise<void> {
    if (this.ready) return this.ready
    const server = createServer(socket => this.accept(socket))
    this.server = server
    server.maxConnections = 32
    this.ready = new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.port, this.address, () => {
        if (this.closed) { server.close(); reject(new Error('closed')); return }
        server.removeListener('error', reject)
        server.on('error', () => void this.close())
        resolve()
      })
    })
    return this.ready
  }

  async offer(ip: string, packet: string, path: string, utf8: boolean, changed: Share['changed']) {
    if (this.closed || this.shares.size >= 32) throw new Error('offer-limit')
    const name = sanitizeRelPath(basename(path))
    if (!name || textEncodingError(name, utf8)) throw new Error('encoding')
    const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || !Number.isSafeInteger(stat.size)) throw new Error('invalid-file')
      if (this.closed) throw new Error('closed')
      try { await this.listen() } catch (err) { this.ready = undefined; throw err }
      if (this.closed || this.shares.size >= 32) throw new Error('offer-limit')
      const timeout = setTimeout(() => this.remove(packet, 'expired'), 10 * 60 * 1000)
      timeout.unref()
      this.shares.set(packet, { ip, handle, size: stat.size, mtime: stat.mtimeMs, timeout, changed })
      const extension = '0:' + name.replace(/:/g, '::') + ':' + stat.size.toString(16) + ':' + Math.floor(stat.mtimeMs / 1000).toString(16) + ':1:\x07'
      return { name, size: stat.size, extension }
    } catch (err) {
      await handle.close()
      throw err
    }
  }

  remove(packet: string, state: OfferState): void {
    const share = this.shares.get(packet)
    if (!share) return
    this.shares.delete(packet)
    clearTimeout(share.timeout)
    share.socket?.destroy()
    void share.handle.close().catch(() => {})
    share.changed(state)
  }

  revoke(ip: string, packet: string, state: 'declined' | 'cancelled'): boolean {
    if (this.shares.get(packet)?.ip !== ip) return false
    this.remove(packet, state)
    return true
  }

  private accept(socket: Socket): void {
    socket.on('error', () => {})
    const ip = socket.remoteAddress
    if (![...this.shares.values()].some(share => share.ip === ip)) { socket.destroy(); return }
    this.connections.add(socket)
    socket.once('close', () => this.connections.delete(socket))
    socket.setTimeout(10000, () => socket.destroy())
    let header = Buffer.alloc(0)
    const read = (chunk: Buffer): void => {
      if (header.length + chunk.length > 2048) { socket.destroy(); return }
      header = Buffer.concat([header, chunk])
      const packet = readIpmsg(header)
      const fields = packet?.body.match(/^([0-9a-f]{1,16}):0:([0-9a-f]{1,14}):$/i)
      if (!packet || !fields || (packet.command & 0xff) !== IPMSG.getFile) {
        if (header.includes(0)) socket.destroy()
        return
      }
      socket.removeListener('data', read)
      const number = BigInt('0x' + fields[1]).toString()
      const share = this.shares.get(number)
      const offset = Number.parseInt(fields[2], 16)
      if (!share || share.ip !== ip || share.socket || !Number.isSafeInteger(offset) || offset > share.size) { socket.destroy(); return }
      share.socket = socket
      clearTimeout(share.timeout)
      socket.setTimeout(30000)
      void this.serve(number, share, socket, offset)
    }
    socket.on('data', read)
  }

  private async serve(packet: string, share: Share, socket: Socket, offset: number): Promise<void> {
    try {
      const stat = await share.handle.stat()
      if (stat.size !== share.size || stat.mtimeMs !== share.mtime) throw new Error('changed-file')
      if (offset === share.size) await new Promise<void>((resolve, reject) => {
        socket.once('close', () => reject(new Error('closed')))
        socket.end(resolve)
      })
      else await pipeline(share.handle.createReadStream({ start: offset, end: share.size - 1, autoClose: false }), socket)
      this.remove(packet, 'served')
    } catch { this.remove(packet, 'failed') }
  }

  stopListening(): Promise<void> {
    const server = this.server
    this.server = undefined
    this.ready = undefined
    if (!server) return Promise.resolve()
    for (const socket of this.connections) socket.destroy()
    return new Promise(resolve => server.close(() => resolve()))
  }

  async close(): Promise<void> {
    this.closed = true
    await this.stopListening()
    for (const packet of this.shares.keys()) this.remove(packet, 'expired')
  }
}
