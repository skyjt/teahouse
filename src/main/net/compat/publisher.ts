import { constants } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { createServer, type Server, type Socket } from 'node:net'
import { basename } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { NWT_MAX_INLINE_IMAGE_BYTES } from '../../../shared/nwt'
import { sanitizeRelPath } from '../../util/sanitize'
import { IPMSG, readIpmsg, textEncodingError } from './ipmsg'

const MAX_BUFFERED_BYTES = 2 * NWT_MAX_INLINE_IMAGE_BYTES
export type NwtAttachment = string | { name: string; bytes: Buffer }
type OfferState = 'served' | 'expired' | 'failed' | 'declined' | 'cancelled'
interface Share {
  ip: string
  source: FileHandle | Buffer
  size: number
  mtime: number
  timeout: NodeJS.Timeout
  socket?: Socket
  changed: (state: OfferState) => void
}

// An offer authorizes one selected peer to fetch one opened file or in-memory screenshot.
export class NwtPublisher {
  private server?: Server
  private ready?: Promise<void>
  private closed = false
  private shares = new Map<string, Share>()
  private bufferedBytes = 0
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

  async offer(ip: string, packet: string, attachment: NwtAttachment, utf8: boolean, changed: Share['changed']) {
    if (this.closed || this.shares.size >= 32) throw new Error('offer-limit')
    const name = sanitizeRelPath(basename(typeof attachment === 'string' ? attachment : attachment.name))
    if (!name || textEncodingError(name, utf8)) throw new Error('encoding')
    const source = typeof attachment === 'string'
      ? await open(attachment, constants.O_RDONLY | constants.O_NONBLOCK) : attachment.bytes
    try {
      let size: number, mtime: number
      if (Buffer.isBuffer(source)) {
        size = source.length
        mtime = Date.now()
      } else {
        const stat = await source.stat()
        if (!stat.isFile() || !Number.isSafeInteger(stat.size)) throw new Error('invalid-file')
        size = stat.size
        mtime = stat.mtimeMs
      }
      if (this.closed) throw new Error('closed')
      try { await this.listen() } catch (err) { this.ready = undefined; throw err }
      if (this.closed || this.shares.size >= 32 || this.shares.has(packet)) throw new Error('offer-limit')
      if (Buffer.isBuffer(source)) {
        if (this.bufferedBytes + size > MAX_BUFFERED_BYTES) throw new Error('offer-limit')
        this.bufferedBytes += size
      }
      const timeout = setTimeout(() => this.remove(packet, 'expired'), 10 * 60 * 1000)
      timeout.unref()
      this.shares.set(packet, { ip, source, size, mtime, timeout, changed })
      const extension = '0:' + name.replace(/:/g, '::') + ':' + size.toString(16) + ':' + Math.floor(mtime / 1000).toString(16) + ':1:\x07'
      return { name, size, extension }
    } catch (err) {
      if (!Buffer.isBuffer(source)) await source.close()
      throw err
    }
  }

  remove(packet: string, state: OfferState): void {
    const share = this.shares.get(packet)
    if (!share) return
    this.shares.delete(packet)
    clearTimeout(share.timeout)
    share.socket?.destroy()
    if (Buffer.isBuffer(share.source)) this.bufferedBytes -= share.size
    else void share.source.close().catch(() => {})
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
      const { source } = share
      if (!Buffer.isBuffer(source)) {
        const stat = await source.stat()
        if (stat.size !== share.size || stat.mtimeMs !== share.mtime) throw new Error('changed-file')
      }
      if (offset === share.size) await new Promise<void>((resolve, reject) => {
        socket.once('close', () => reject(new Error('closed')))
        socket.end(resolve)
      })
      else await pipeline(Buffer.isBuffer(source) ? Readable.from(source.subarray(offset))
        : source.createReadStream({ start: offset, end: share.size - 1, autoClose: false }), socket)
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
