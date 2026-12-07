import { createHash } from 'node:crypto'
import { inspectImageMetadata } from '../../../shared/image-metadata'
import type { NwtPeer } from '../../../shared/nwt'

interface Photo { data: Buffer; mimeType: string }
interface Pending {
  digest: string
  promise: Promise<Photo | null>
  finish: (photo: Photo | null) => void
}

const maxBytes = 128 * 1024

/** One photo per known peer. List snapshots only carry its digest. */
export class NwtAvatars {
  private cache = new Map<string, Photo>()
  private pending = new Map<string, Pending>()

  read(peer: NwtPeer | undefined, digest: string, request: () => boolean): Promise<Photo | null> {
    if (!peer?.uid || peer.avatarDigest !== digest) return Promise.resolve(null)
    const uid = peer.uid
    const cached = this.cache.get(uid)
    if (cached || !peer.online) return Promise.resolve(cached ?? null)
    const previous = this.pending.get(uid)
    if (previous?.digest === digest) return previous.promise
    previous?.finish(null)

    let resolvePhoto!: (photo: Photo | null) => void
    const promise = new Promise<Photo | null>(resolve => { resolvePhoto = resolve })
    const finish = (photo: Photo | null): void => {
      clearTimeout(timer)
      this.pending.delete(uid)
      resolvePhoto(photo)
    }
    const timer = setTimeout(() => finish(null), 60_000)
    timer.unref()
    this.pending.set(uid, { digest, promise, finish })
    if (!request()) finish(null)
    return promise
  }

  receive(uid: string, digest: string, data: unknown): void {
    const load = this.pending.get(uid)
    if (!load || load.digest !== digest) return
    let photo: Photo | null = null
    if (typeof data === 'string' && data.length <= Math.ceil(maxBytes / 3) * 4) {
      const bytes = Buffer.from(data, 'base64')
      const info = inspectImageMetadata(bytes)
      if (bytes.length <= maxBytes && info && !info.animated && info.width <= 512 && info.height <= 512 &&
          createHash('md5').update(bytes).digest('hex') === digest) {
        photo = { data: bytes, mimeType: 'image/' + info.format }
        this.cache.set(uid, photo)
      }
    }
    load.finish(photo)
  }

  offline(uid: string): void { this.pending.get(uid)?.finish(null) }

  forget(uid: string): void {
    this.offline(uid)
    this.cache.delete(uid)
  }
}
