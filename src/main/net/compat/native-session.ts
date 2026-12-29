import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash, randomInt, randomUUID } from 'node:crypto'
import { constants, readFileSync, statSync } from 'node:fs'
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import type { NwtHistory } from '../../store/nwt-history'
import type { NudgeResult } from '../../../shared/ipc'
import { NwtAvatars } from './avatars'
import { inspectImageMetadata, isInlineImageMetadata } from '../../../shared/image-metadata'
import { NWT_MAX_INLINE_IMAGE_BYTES, canRequestNwtDirectFile, canRetryNwtImage, isKnownNwtPeer, isNwtViewerId, nwtImageFailureText, validNwtLinkRanges, type NwtImageFailure, type NwtContentPart, type NwtInlineImage, type NwtGroup, type NwtMessage, type NwtPeer, type NwtResult, type NwtView, type NwtEnableIssue } from '../../../shared/nwt'
import { consumeNudgeLimit } from '../../services/nudge-limit'
import { activeLanInterfaces, type LanInterface } from './lan'
import { validNwtTarget } from './nwt'

interface Options {
  history?: () => NwtHistory | undefined
  root: string
  python?: string
  groupFile: string
  identity: () => { nick: string; uid: string }
  directReceiveDir?: () => { path: string; useDefault: boolean } | undefined
  changed: () => void
  onNudge: () => void
  scanScope?: () => { scanRanges: string[]; manualPeers: string[] }
  interfaces?: () => LanInterface[]
  /** undefined = automatic, '' = configured adapter unavailable. */
  adapterAddress?: () => string | undefined
}
type FileState = NonNullable<NwtMessage['file']>['state']
const maxImageBytes = NWT_MAX_INLINE_IMAGE_BYTES
const imageChunkBytes = 48 * 1024
const fileStates = new Set<FileState>(['offered', 'saving', 'saved', 'failed', 'waiting', 'served', 'expired', 'declined', 'cancelled'])
const id = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s)
const identityKey = (uid: string): string => 'nwt:' + uid

/** Supervises the bundled ENet endpoint. Only selected paths cross this private pipe. */
export class NativeSession {
  private child?: ChildProcessWithoutNullStreams
  private boundAddress?: string
  private boundNetmask?: string
  private groupStorageError = false
  private running = false
  private error: NwtView['error'] = ''
  private lifecycle = Promise.resolve()
  private refreshTimer?: NodeJS.Timeout
  private sequence = 0
  private counter = BigInt(Date.now()) * 1048576n + BigInt(randomInt(1048576))
  private requests = new Map<number, (result: NwtResult) => void>()
  private peers = new Map<string, NwtPeer>()
  private peersRevision = 0
  private fullPeersRevision = 0
  private peerVersions = new Map<string, number>()
  private avatars = new NwtAvatars()
  private groups = new Map<string, NwtGroup>()
  private targets = new Set<string>()
  private messages: NwtMessage[] = []
  // Classic can reuse a task number. Only live tasks are indexed by their wire key.
  private activeFiles = new Map<string, NwtMessage>()
  private directRequests = new Map<NwtMessage, Promise<NwtResult>>()
  private images = new Map<string, { bytes: Buffer; mime: string }>()
  private loadingImages = new Set<string>()
  private incomingImage?: { key: string; bytes: Buffer; received: number }
  private imageBytes = 0
  private acks = new Map<string, NodeJS.Timeout>()
  private incomingNudges = new Map<string, number[]>()
  private outgoingNudges = new Map<string, number[]>()

  constructor(private readonly opts: Options) {}

  /** Older releases saved group rosters even when their message history was memory-only. */
  restoreGroupContacts(): void {
    const history = this.opts.history?.()
    if (!history) return
    try {
      const file = statSync(this.opts.groupFile)
      if (!file.isFile() || file.size > 2 * 1024 * 1024) return
      const saved = JSON.parse(readFileSync(this.opts.groupFile, 'utf8'))
      if (saved?.self !== this.opts.identity().uid || !Array.isArray(saved.groups)) return
      for (const g of saved.groups.slice(0, 128)) {
        if (!g || !id(g.id) || !id(g.owner) || history.findContact('group:' + g.id) ||
          typeof g.name !== 'string' || !['joined','waiting','invited','left'].includes(g.state) ||
          !g.members || typeof g.members !== 'object' || Array.isArray(g.members)) continue
        const members = Object.entries<unknown>(g.members)
        if (members.length > 256 || members.some(([uid, name]) => !id(uid) || typeof name !== 'string')) continue
        history.contact({ kind: 'group', id: g.id, name: g.name, owner: g.owner, state: g.state,
          online: false, seen: file.mtimeMs, members: members.map(([uid,name]) => ({id: uid, name: name as string})) })
      }
    } catch { /* Missing or unreadable legacy rosters do not affect the chat database. */ }
  }

  enableIssue(): NwtEnableIssue | undefined {
    if (this.running || !this.error) return undefined
    return this.error === 'port-busy' ? 'native-ports-busy' : 'compat-start-failed'
  }

  isRunning(): boolean { return this.running }

  private resetPeerVersions(): void {
    this.peerVersions.clear()
    this.fullPeersRevision = ++this.peersRevision
  }

  snapshot(since?: number): NwtView {
    const own = this.opts.identity().uid
    const groups = [...this.groups.values()].map(g => {
      const others = g.members.filter(m => m.id !== own)
      const offlineMembers = others.filter(m => !this.peers.get(m.id)?.online).length
      const online = this.running && (g.state === 'joined' ? offlineMembers < others.length : !!this.peers.get(g.owner)?.online)
      return { ...g, online, offlineMembers }
    })
    const delta = since !== undefined && since >= this.fullPeersRevision && since <= this.peersRevision
    let peers: NwtPeer[] = []
    if (!delta) peers = [...this.peers.values()]
    else if (since !== this.peersRevision) {
      for (const [uid, version] of this.peerVersions) if (version > since) peers.push(this.peers.get(uid)!)
    }
    return { mode: 'native', selfUid: own, groupStorageError: this.groupStorageError, running: this.running, error: this.error, targets: [...this.targets],
      peersRevision: this.peersRevision, ...(delta ? { peersDelta: true } : {}), peers, groups, messages: this.messages }
  }

  private config() {
    const destination = this.opts.directReceiveDir?.()
    const interfaces = (this.opts.interfaces ?? activeLanInterfaces)()
      .filter(nic => this.boundAddress === undefined || nic.address === this.boundAddress)
      .map(({ address, netmask }) => ({ address, netmask }))
    return { ...this.opts.identity(), ...this.opts.scanScope?.(),
      directReceiveDir: destination?.path ?? '', createDirectDir: destination?.useDefault === true,
      targets: [...this.targets], interfaces }
  }

  private cachedAddresses(): [string, string][] {
    this.resetPeerVersions()
    const addresses: [string, string][] = []
    for (const { contact } of this.opts.history?.()?.list() ?? []) {
      if (!isKnownNwtPeer(contact) || !id(contact.uid) || !validNwtTarget(contact.ip)) continue
      const live = this.peers.get(contact.uid)
      if (!live?.online) this.peers.set(contact.uid, { ...contact, online: false, chatConnected: false, presencePending: true })
      addresses.push([contact.uid, live?.online ? live.ip : contact.ip])
    }
    return addresses
  }

  private sendCachedAddresses(addresses: [string, string][]): void {
    for (let i = 0; i < addresses.length; i += 256) {
      this.child?.stdin.write(JSON.stringify({ op: 'cacheContacts', contacts: addresses.slice(i, i + 256) }) + '\n')
    }
  }

  reloadContacts(): void {
    if (this.running) this.sendCachedAddresses(this.cachedAddresses())
  }

  setEnabled(enable: boolean): Promise<void> {
    this.lifecycle = this.lifecycle.then(() => enable ? this.start() : this.stop())
    return this.lifecycle
  }

  private start(): Promise<void> {
    if (this.child) return Promise.resolve()
    this.error = ''
    // Discovery, ENet and the two file/image channels must use the same address
    // until the helper exits. Never fall back to wildcard on a stale selection.
    this.boundAddress = this.opts.adapterAddress?.()
    const config = this.config()
    if (this.boundAddress !== undefined && (!this.boundAddress || !config.interfaces.length)) {
      this.error = 'network'
      this.opts.changed()
      return Promise.resolve()
    }
    this.boundNetmask = this.boundAddress ? config.interfaces[0].netmask : undefined
    const python = this.opts.python ?? (process.platform === 'win32' ? 'python' : 'python3')
    const child = spawn(python, ['-I', '-B', '-u', join(this.opts.root, 'endpoint.py')], { stdio: 'pipe', windowsHide: true })
    this.child = child
    child.stderr.resume()
    child.stdin.on('error', () => {})
    return new Promise(resolve => {
      const startup = setTimeout(() => child.kill(), 6500)
      const settled = () => { clearTimeout(startup); resolve() }
      createInterface({ input: child.stdout }).on('line', line => {
        if (this.child !== child || line.length > 262144) return
        try {
          const e = JSON.parse(line)
          if (e.event === 'imageChunk') {
            this.imageChunk(e)
            return
          }
          if (e.event === 'avatar') {
            if (id(e.uid) && id(e.key)) this.avatars.receive(e.uid, e.key, e.data)
            return
          }
          if (e.event === 'ready') {
            this.running = true
            this.refreshTimer = setInterval(() => this.configure(), 45000)
            this.refreshTimer.unref()
            this.configure() // Settings may have changed while the helper was starting.
            settled()
          } else if (e.event === 'error') {
            this.error = e.reason === 'port-busy' ? 'port-busy' : 'network'
          } else this.event(e)
          this.opts.changed()
        } catch { /* Ignore an incomplete helper event. */ }
      })
      const closed = () => {
        if (child !== this.child) return
        this.child = undefined
        this.running = false
        this.error ||= 'network'
        clearInterval(this.refreshTimer)
        this.resetPeerVersions()
        for (const [uid, peer] of this.peers) {
          peer.online = false
          peer.profilePending = false
          peer.presencePending = false
          peer.chatConnected = false
          this.avatars.offline(uid)
        }
        for (const m of new Set([...this.messages, ...this.activeFiles.values()])) {
          const interrupted = m.state === 'pending' || !!m.file && ['offered', 'waiting', 'saving', 'failed'].includes(m.file.state)
          if (m.state === 'pending') m.state = 'unconfirmed'
          if (m.file && ['offered', 'waiting', 'saving', 'failed'].includes(m.file.state)) {
            m.file.state = 'expired'
            delete m.file.directRequested
            delete m.file.transferred
          }
          if (interrupted) this.opts.history?.()?.update(m)
        }
        this.activeFiles.clear()
        for (const key of this.loadingImages) this.imageState(key, 'failed', 'transfer')
        this.loadingImages.clear()
        this.incomingImage = undefined
        for (const t of this.acks.values()) clearTimeout(t)
        this.acks.clear()
        for (const finish of this.requests.values()) finish('disabled')
        settled()
        this.opts.changed()
      }
      child.once('error', closed)
      child.once('close', closed)
      const addresses = this.cachedAddresses()
      const binding = this.boundAddress ? { bind: this.boundAddress, listenBroadcast: true } : {}
      child.stdin.write(JSON.stringify({ ...config, ...binding, stateFile: this.opts.groupFile, cacheBatches: Math.ceil(addresses.length / 256) }) + '\n')
      this.sendCachedAddresses(addresses)
    })
  }

  private async closeHelper(): Promise<void> {
    const child = this.child
    if (child) await new Promise<void>(resolve => {
      const timer = setTimeout(() => child.kill('SIGKILL'), 1500)
      child.once('close', () => { clearTimeout(timer); resolve() })
      if (child.stdin.writable) child.stdin.end('{"op":"stop"}\n')
    })
  }

  private async stop(): Promise<void> {
    await this.closeHelper()
    this.error = ''
    this.opts.changed()
  }

  private write(op: string, data: object): boolean {
    if (!this.running || !this.child?.stdin.writable || this.child.stdin.writableLength > 262144) return false
    this.child.stdin.write(JSON.stringify({ op, ...data }) + '\n')
    return true
  }

  private request(op: string, data: object): Promise<NwtResult> {
    if (!this.running || this.requests.size >= 128) return Promise.resolve('disabled')
    return new Promise(resolve => {
      const req = ++this.sequence
      const timer = setTimeout(() => finish('network'), 20_000)
      const finish = (result: NwtResult) => { clearTimeout(timer); this.requests.delete(req); resolve(result) }
      this.requests.set(req, finish)
      if (!this.write(op, { ...data, req })) finish('network')
    })
  }

  private add(m: NwtMessage): void {
    // Identify each occurrence separately: the same image can appear in several conversations.
    for (const part of m.parts ?? []) {
      if (part.kind === 'image') part.viewerId = 'nwt-img-' + randomUUID()
    }
    const history = this.opts.history?.()
    if (history) {
      const key = m.conversation ?? ''
      const contact = key.startsWith('group:') ? this.groups.get(key.slice(6)) : this.peers.get(key.slice(4))
      if (contact) history.contact(contact)
      history.add(m)
    }
    this.messages.push(m)
    if (this.messages.length > 256) {
      const old = this.messages.findIndex(x => !this.acks.has(x.id) && !['waiting', 'saving', 'offered'].includes(x.file?.state ?? ''))
      if (old >= 0) this.messages.splice(old, 1)
    }
  }

  readImage(key: unknown): NwtInlineImage | null {
    if (typeof key !== 'string') return null
    const image = this.images.get(key) ?? this.opts.history?.()?.image(key)
    if (!image) return null
    return { mime: image.mime, bytes: Uint8Array.from(image.bytes).buffer }
  }

  viewerImage(viewerId: unknown) {
    if (!isNwtViewerId(viewerId)) return null
    for (const message of this.messages) {
      for (const part of message.parts ?? []) {
        if (part.kind !== 'image' || part.viewerId !== viewerId || part.state !== 'ready') continue
        const image = this.images.get(part.key)
        if (image) return { ...image, conversation: message.conversation }
      }
    }
    return this.opts.history?.()?.viewer(viewerId) ?? null
  }

  viewerNeighbors(viewerId: string, conversation: string) {
    const history = this.opts.history?.()
    if (history && !history.failed) return history.neighbors(viewerId, conversation)
    const ids: string[] = []
    for (const m of this.messages) {
      if (m.conversation !== conversation) continue
      for (const p of m.parts ?? []) {
        if (p.kind === 'image' && p.viewerId && p.state === 'ready' && this.images.has(p.key)) ids.push(p.viewerId)
      }
    }
    const i = ids.indexOf(viewerId)
    return { previous: ids[i - 1] ?? null, next: i < 0 ? null : ids[i + 1] ?? null }
  }

  async readAvatar(uid: string, digest: string) {
    const history = this.opts.history?.()
    const peer = this.peers.get(uid)
    const profile = peer?.profilePending || !peer ? history?.findContact(identityKey(uid)) : peer
    if (!profile || !('avatarDigest' in profile) || profile.avatarDigest !== digest) return null
    const cached = history?.media(digest, true)
    if (cached) return { data: cached.bytes, mimeType: cached.mime }
    const photo = await this.avatars.read(peer, digest, () => !!peer?.chatConnected && this.write('loadAvatar', { uid, key: digest }))
    if (photo) history?.storeMedia(digest, photo.data, photo.mimeType, true)
    return photo
  }

  retryImage(key: unknown): NwtResult {
    if (typeof key !== 'string' || key.length !== 65) return 'disabled'
    const [uid, digest] = key.split('/')
    const offered = [...this.messages, ...(this.opts.history?.()?.imageMessages(key) ?? [])].some(m => m.parts?.some(p => p.kind === 'image' && p.key === key && canRetryNwtImage(p)))
    if (!offered || !this.peers.get(uid)?.online || this.loadingImages.has(key)) return 'disabled'
    if (!this.write('loadImage', { uid, key: digest })) return 'network'
    this.loadingImages.add(key)
    this.imageState(key, 'loading')
    this.opts.changed()
    return 'ok'
  }

  private imageState(key: string, state: 'loading' | 'ready' | 'failed', reason?: NwtImageFailure, port?: number): void {
    const history = this.opts.history?.()
    const affected = new Map((history?.imageMessages(key) ?? []).map(m => [m.id, m]))
    for (const m of this.messages) {
      if (m.parts?.some(p => p.kind === 'image' && p.key === key)) affected.set(m.id, m)
    }
    for (const m of affected.values()) {
      for (const part of m.parts ?? []) {
        if (part.kind !== 'image' || part.key !== key) continue
        part.state = state
        if (reason) part.reason = reason
        else delete part.reason
        if (port) part.port = port
        else delete part.port
      }
      history?.update(m)
    }
  }

  private imageChunk(e: Record<string, unknown>): void {
    const { uid, key: digest, size, offset, data } = e
    if (!id(uid) || !id(digest) || typeof data !== 'string' ||
        typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0 || size > maxImageBytes ||
        typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset >= size) return
    const key = uid + '/' + digest
    const length = Math.min(imageChunkBytes, size - offset)
    if (!this.loadingImages.has(key) || data.length !== 4 * Math.ceil(length / 3)) return
    if (offset === 0) this.incomingImage = { key, bytes: Buffer.alloc(size), received: 0 }
    const image = this.incomingImage
    if (image?.key !== key || image.bytes.length !== size || image.received !== offset) return
    image.received += image.bytes.write(data, offset, length, 'base64')
  }

  private imageResult(uid: string, digest: string, e: Record<string, unknown>): void {
    const key = uid + '/' + digest
    if (!this.loadingImages.delete(key)) return
    const image = this.incomingImage?.key === key ? this.incomingImage : undefined
    if (image) this.incomingImage = undefined
    if (typeof e.reason === 'string' && Object.prototype.hasOwnProperty.call(nwtImageFailureText, e.reason)) {
      const port = typeof e.port === 'number' && Number.isInteger(e.port) && e.port >= 1024 && e.port <= 65535 ? e.port : undefined
      this.imageState(key, 'failed', e.reason as NwtImageFailure, port)
      return
    }
    if (!image || image.received !== image.bytes.length || image.received !== e.size) {
      this.imageState(key, 'failed', 'transfer')
      return
    }
    const bytes = image.bytes
    const meta = inspectImageMetadata(bytes)
    if (createHash('md5').update(bytes).digest('hex') !== digest) this.imageState(key, 'failed', 'checksum')
    else if (!meta) this.imageState(key, 'failed', 'format')
    else if (!isInlineImageMetadata(meta)) this.imageState(key, 'failed', 'dimensions')
    else { this.cacheImage(key, bytes, 'image/' + meta.format); this.imageState(key, 'ready'); return }
    this.write('imageUnsupported', { uid, key: digest })
  }

  private cacheImage(key: string, bytes: Buffer, mime: string): void {
    const history = this.opts.history?.()
    history?.storeMedia(key.slice(33), bytes, mime)
    if (!this.images.has(key)) {
      this.images.set(key, { bytes, mime })
      this.imageBytes += bytes.length
      while (this.imageBytes > 64 * 1024 * 1024 || this.images.size > 256) {
        const [oldKey, image] = this.images.entries().next().value!
        this.imageBytes -= image.bytes.length
        this.images.delete(oldKey)
        if (!history?.hasMedia(oldKey)) this.imageState(oldKey, 'failed', 'expired')
      }
    }
  }

  private contentParts(uid: string, raw: unknown): NwtContentPart[] | undefined {
    if (!Array.isArray(raw) || !raw.length || raw.length > 256) return
    return raw.map(part => {
      if (part?.kind === 'text' && typeof part.text === 'string') {
        const text = part.text
        return validNwtLinkRanges(text, part.linkRanges)
          ? { kind: 'text', text, linkRanges: part.linkRanges }
          : { kind: 'text', text }
      }
      if (part?.kind === 'image' && id(part.key)) {
        const key = uid + '/' + part.key
        if (this.images.has(key) || this.opts.history?.()?.hasMedia(key)) return { kind: 'image', key, state: 'ready' }
        if (!this.loadingImages.has(key)) {
          if (!this.write('loadImage', { uid, key: part.key })) return { kind: 'image', key, state: 'failed' }
          this.loadingImages.add(key)
        }
        return { kind: 'image', key, state: 'loading' }
      }
      return { kind: 'unavailable', image: part?.image === true }
    })
  }

  private event(e: Record<string, unknown>): void {
    if (e.event === 'directFileRequest') {
      if (id(e.uid) && id(e.token) && typeof e.key === 'string' && e.key.startsWith('native-file/in/' + e.uid + '/')) {
        this.write('answerDirectFile', { key: e.key, token: e.token, directory: this.opts.directReceiveDir?.()?.path ?? '' })
      }
      return
    }
    if (e.event === 'reply' && typeof e.req === 'number' && typeof e.result === 'string') {
      this.requests.get(e.req)?.(e.result as NwtResult)
      return
    }
    if (e.event === 'groupStorageError') { this.groupStorageError = true; return }
    if (e.event === 'group' && id(e.id) && id(e.owner) && typeof e.name === 'string' && Array.isArray(e.members)
        && ['invited','waiting','joined','left'].includes(String(e.state))) {
      const group: NwtGroup = { kind: 'group', id: e.id, owner: e.owner, name: e.name, online: false, seen: Date.now(),
        ...(typeof e.pendingInvitations === 'number' ? { pendingInvitations: e.pendingInvitations } : {}),
        state: e.state as NwtGroup['state'], members: e.members.filter(m => m && id(m.id) && typeof m.name === 'string') }
      this.groups.set(e.id, group)
      this.opts.history?.()?.contact(group)
      return
    }
    if (e.event === 'fileProgress') {
      // Only the live snapshot needs progress. Avoid rewriting history on every chunk.
      const file = typeof e.key === 'string' ? this.activeFiles.get(e.key)?.file : undefined
      const bytes = e.transferred
      if (file && (file.state === 'waiting' || file.state === 'saving') &&
          typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes >= (file.transferred ?? 0) && bytes <= file.size) {
        file.transferred = bytes
      }
      return
    }
    if (e.event === 'fileState' && fileStates.has(e.state as FileState)) {
      const history = this.opts.history?.()
      const m = typeof e.key === 'string' ? this.activeFiles.get(e.key) : undefined
      if (m && m.file) {
        m.file.state = e.state as FileState
        delete m.file.directRequested
        delete m.file.transferred
        if (e.state === 'saved' && typeof e.savedName === 'string') m.file.name = e.savedName
        const path = e.state === 'saved' && m.state === 'received' && typeof e.savedPath === 'string' && isAbsolute(e.savedPath) ? e.savedPath : undefined
        history?.update(m, path)
        if (e.state !== 'saving' && !(e.state === 'failed' && m.state === 'received')) this.activeFiles.delete(e.key as string)
      }
      return
    }
    if (e.event === 'absent' && Array.isArray(e.uids)) {
      for (const uid of e.uids) {
        const p = this.peers.get(uid)
        if (p?.presencePending && !p.online) {
          p.presencePending = false
          this.peerVersions.set(uid, ++this.peersRevision)
        }
      }
      return
    }
    if (!id(e.uid)) return
    const at = Date.now(), uid = e.uid, conversation = identityKey(uid)
    let p = this.peers.get(uid)
    if (e.event === 'present' && validNwtTarget(e.ip) && isKnownNwtPeer(p)) {
      const moved = e.ip !== p.ip
      Object.assign(p, { ip: e.ip, online: true, seen: at, profilePending: false, presencePending: false, chatConnected: false })
      this.peerVersions.set(uid, ++this.peersRevision)
      if (moved) this.opts.history?.()?.contact(p)
      return
    }
    if ((e.event === 'discovered' || e.event === 'peer') && validNwtTarget(e.ip)) {
      if (!p) {
        if (this.peers.size >= 4096) {
          const inactive = [...this.peers].find(([,x]) => !x.online && !this.messages.some(m => m.conversation === identityKey(x.uid!)))
          if (!inactive) return
          this.avatars.forget(inactive[0])
          this.peers.delete(inactive[0])
          this.resetPeerVersions()
        }
        const known = this.opts.history?.()?.findContact(identityKey(uid))
        p = known && 'uid' in known ? { ...known, online: false } : { uid, ip: e.ip, name: e.ip, client: 'nwt', group: '', online: false, seen: at }
        this.peers.set(uid, p)
      }
      if (e.event === 'peer' && typeof e.name === 'string') {
        const avatarDigest = id(e.avatar) ? e.avatar : undefined
        const changed = p.name !== e.name || p.ip !== e.ip || p.avatarDigest !== avatarDigest ||
          p.supportsFile !== (e.file === true) || p.supportsNudge !== (e.nudge === true) || p.supportsGroup !== (e.groupChat === true)
        if (p.avatarDigest !== avatarDigest) this.avatars.forget(uid)
        Object.assign(p, { ip: e.ip, name: e.name, avatarDigest, online: true, seen: at, profilePending: false, presencePending: false, chatConnected: true, supportsFile: e.file === true,
          supportsDirectFile: e.directFile === true && e.file === true,
          supportsNudge: e.nudge === true, supportsGroup: e.groupChat === true })
        if (changed) this.opts.history?.()?.contact(p)
      } else if (e.event === 'discovered' && !p.online) {
        if (p.name === p.ip) p.name = e.ip
        p.ip = e.ip
        p.profilePending = true
      }
      p.seen = at
      this.peerVersions.set(uid, ++this.peersRevision)
      return
    }
    if (!p) return
    if (e.event === 'offline') { p.online = false; p.profilePending = false; p.presencePending = false; p.chatConnected = false; this.avatars.offline(uid); this.peerVersions.set(uid, ++this.peersRevision); return }
    if (e.event === 'image' && id(e.key)) { this.imageResult(uid, e.key, e); return }
    if (e.event === 'ack' && typeof e.num === 'string') {
      const key = conversation + '/' + e.num, m = this.messages.find(x => x.id === key) ?? this.opts.history?.()?.get(key)
      if (m && (m.state === 'pending' || m.state === 'unconfirmed')) { m.state = 'acknowledged'; this.opts.history?.()?.update(m) }
      clearTimeout(this.acks.get(key)); this.acks.delete(key)
    } else if (e.event === 'message' && typeof e.num === 'string' && typeof e.text === 'string') {
      const messageId = 'in/' + (e.gid || '') + '/' + uid + '/' + e.num + '/' + e.stamp
      if (this.opts.history?.()?.get(messageId)) return
      const message: NwtMessage = {
        id: messageId, ip: p.ip, at, sender: p.name, senderUid: uid, state: 'received',
        conversation: id(e.gid) ? 'group:' + e.gid : conversation, text: e.text
      }
      if (e.notice === 'native-recall-request') {
        // A request is not proof that any particular local message should be removed.
        message.notice = e.notice
        message.text = ''
      } else {
        message.wireNumber = e.num
        message.parts = this.contentParts(uid, e.parts)
        if (e.notice === 'native-media') message.notice = e.notice
      }
      this.add(message)
    } else if (e.event === 'nudge' && consumeNudgeLimit(this.incomingNudges, uid, at).ok) {
      this.add({ id: 'shake/' + (++this.counter), ip: p.ip, conversation, at, text: '', notice: 'nudge', state: 'received' })
      if (!this.opts.history?.()?.isMuted(conversation)) this.opts.onNudge()
    } else if (e.event === 'file' && typeof e.key === 'string' && typeof e.name === 'string' && typeof e.size === 'number'
        && !this.activeFiles.has(e.key) && (e.state === 'offered' || e.state === 'waiting')) {
      const message: NwtMessage = { id: e.key + '/' + randomUUID(), ip: p.ip, at, conversation, text: '', state: e.direction === 'in' ? 'received' : 'sent',
        file: { name: e.name, size: e.size, state: e.state } }
      this.activeFiles.set(e.key, message)
      this.add(message)
    }
  }

  configure(): void {
    if (!this.running) return
    const config = this.config()
    if (this.boundAddress && (config.interfaces[0]?.netmask !== this.boundNetmask ||
        this.opts.adapterAddress?.() !== this.boundAddress)) {
      // A new address or broadcast subnet requires fresh sockets. Stop accepting
      // work immediately, but wait for port release before allowing a restart.
      this.running = false
      this.error = 'network'
      clearInterval(this.refreshTimer)
      const closed = this.closeHelper()
      this.lifecycle = this.lifecycle.then(() => closed)
      this.opts.changed()
      return
    }
    this.write('configure', config)
  }
  refresh(): void { this.configure(); this.write('refreshPresence', {}) }
  openContact(key: string): void {
    const uid = key.startsWith('group:') ? this.groups.get(key.slice(6))?.owner : this.contact(key)?.uid
    if (uid && uid !== this.opts.identity().uid) this.write('openPeer', { uid })
  }
  prepareRangeScan(cidr: string): void { this.write('scanRange', { cidr }) }
  probe(ip: string): void { if (validNwtTarget(ip)) this.write('probe', { ip }) }
  replaceTargets(items: string[]): void {
    this.targets = new Set(items.filter(validNwtTarget).slice(0,32))
    this.configure()
    this.opts.changed()
  }
  changeTarget(ip: unknown, add: boolean): NwtResult {
    if (!validNwtTarget(ip) || ip.startsWith('127.') || (this.opts.interfaces ?? activeLanInterfaces)().some(n => n.address === ip)) return 'invalid-target'
    if (add && !this.targets.has(ip) && this.targets.size >= 32) return 'too-many'
    if (add) this.targets.add(ip)
    else this.targets.delete(ip)
    this.configure()
    if (add) this.probe(ip)
    this.opts.changed()
    return 'ok'
  }
  private contact(target: unknown): NwtPeer | undefined {
    if (typeof target !== 'string') return
    return target.startsWith('nwt:') ? this.peers.get(target.slice(4)) : [...this.peers.values()].find(p => p.ip === target && p.online)
  }

  canOffer(target: unknown): boolean { const p = this.contact(target); return !!(this.running && isKnownNwtPeer(p) && p.supportsFile) }
  canSendImage(target: unknown): boolean {
    if (typeof target !== 'string' || !this.running) return false
    const group = target.startsWith('group:') && this.groups.get(target.slice(6))
    if (!group) return this.canOffer(target)
    return group.state === 'joined' && group.members.some(m => this.peers.get(m.id)?.online)
  }

  async offerImage(target: unknown, path: string): Promise<NwtResult> {
    if (!this.canSendImage(target)) return 'file-unavailable'
    try {
      const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
      let bytes: Buffer
      try {
        const file = await handle.stat()
        if (!file.isFile() || file.size <= 0 || file.size > maxImageBytes) return 'image-unavailable'
        bytes = Buffer.alloc(file.size)
        let offset = 0
        while (offset < file.size) {
          const { bytesRead } = await handle.read(bytes, offset, file.size - offset, offset)
          if (!bytesRead) return 'file-unavailable'
          offset += bytesRead
        }
      } finally { await handle.close() }
      const meta = inspectImageMetadata(bytes)
      if (!isInlineImageMetadata(meta)) return 'image-unavailable'
      return this.sendInlineBytes(target, path, bytes, 'image/' + meta.format)
    } catch { return 'file-unavailable' }
  }

  private sendInlineBytes(target: unknown, path: string, bytes: Buffer, mime: string): Promise<NwtResult> {
    const digest = createHash('md5').update(bytes).digest('hex')
    const key = this.opts.identity().uid + '/' + digest
    this.cacheImage(key, bytes, mime)
    return this.sendMessage(target, '', { path, key: digest, localKey: key })
  }

  async offerImageBytes(target: unknown, value: unknown): Promise<NwtResult> {
    if (!this.canSendImage(target)) return 'file-unavailable'
    if (!(value instanceof ArrayBuffer) || !value.byteLength || value.byteLength > NWT_MAX_INLINE_IMAGE_BYTES) return 'image-unavailable'
    const bytes = Buffer.from(new Uint8Array(value))
    const meta = inspectImageMetadata(bytes)
    if (!isInlineImageMetadata(meta)) return 'image-unavailable'
    let dir: string | undefined
    try {
      dir = await mkdtemp(join(tmpdir(), 'teahouse-nwt-image-'))
      const path = join(dir, 'clipboard.' + meta.format)
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
      if (!this.canSendImage(target)) return 'file-unavailable'
      return await this.sendInlineBytes(target, path, bytes, 'image/' + meta.format)
    } catch { return 'file-unavailable' }
    finally { if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {}) }
  }
  offerFile(target: unknown, path: string): Promise<NwtResult> {
    const peer = this.contact(target)
    return this.running && isKnownNwtPeer(peer) && peer.supportsFile
      ? this.request('offer', { target: identityKey(peer.uid), path }) : Promise.resolve('file-unavailable')
  }
  private activeFile(id: unknown) {
    for (const entry of this.activeFiles) if (entry[1].id === id) return entry
  }

  directFile(id: unknown): Promise<NwtResult> {
    const entry = this.activeFile(id)
    if (!this.running || !entry) return Promise.resolve('file-unavailable')
    const [key, message] = entry
    const file = message.file
    if (message.state !== 'sent' || file?.state !== 'waiting') return Promise.resolve('file-unavailable')
    const pending = this.directRequests.get(message)
    if (pending) return pending
    if (file.directRequested) return Promise.resolve('ok')
    if (!canRequestNwtDirectFile(this.contact(message.conversation), message)) return Promise.resolve('direct-unavailable')

    // Reuse the live offer. A late reply must not modify a new task with a reused wire ID.
    const request = this.request('direct', { key }).then(result => {
      if (result === 'ok' && this.activeFiles.get(key) === message && file.transferred === undefined) {
        file.directRequested = true
        this.opts.changed()
      }
      return result
    }).finally(() => this.directRequests.delete(message))
    this.directRequests.set(message, request)
    return request
  }

  async saveFile(id: unknown, choose: (name: string) => Promise<string | null>, keepBoth = false): Promise<NwtResult> {
    const entry = this.activeFile(id)
    if (!this.running || !entry) return 'file-unavailable'
    const [key, message] = entry
    const file = message.file
    if (message.state !== 'received' || !file || !['offered','failed'].includes(file.state)) return 'file-unavailable'
    const path = await choose(file.name)
    if (!path) return 'ok'
    return this.activeFiles.get(key) === message ? this.request(keepBoth ? 'saveNew' : 'save', { key, path }) : 'file-unavailable'
  }
  declineFile(id: unknown): Promise<NwtResult> {
    const entry = this.activeFile(id)
    return entry ? this.request('decline', { key: entry[0] }) : Promise.resolve('file-unavailable')
  }
  cancelFile(id: unknown): Promise<NwtResult> {
    const entry = this.activeFile(id)
    return entry ? this.request('cancel', { key: entry[0] }) : Promise.resolve('file-unavailable')
  }
  answer(gid: unknown, accept: boolean): Promise<NwtResult> { return this.request('groupAnswer', { gid, accept }) }
  createGroup(name: unknown, invitees: unknown, groupId?: unknown): Promise<NwtResult> {
    if (typeof name !== 'string' || !name.trim() || [...name].length > 64 ||
        (groupId !== undefined && !id(groupId)) || !Array.isArray(invitees) || !invitees.length || invitees.length > 32 ||
        !invitees.every(uid => id(uid) && this.peers.get(uid)?.supportsGroup && this.peers.get(uid)?.online)) {
      return Promise.resolve('group-unavailable')
    }
    return this.request('groupCreate', { name: name.trim(), invitees, gid: groupId })
  }
  async nudge(target: unknown): Promise<NudgeResult> {
    const p = this.contact(target)
    if (!this.running || !isKnownNwtPeer(p) || !p.supportsNudge) return { ok: false, reason: 'invalid' }
    if (!p.online) return { ok: false, reason: 'undelivered' }
    const limit = consumeNudgeLimit(this.outgoingNudges, p.uid, Date.now())
    if (!limit.ok) return limit
    const result = await this.request('nudge', { target: identityKey(p.uid) })
    if (result === 'ok') {
      this.add({ id: 'out/shake/' + (++this.counter), conversation: identityKey(p.uid), ip: p.ip,
        at: Date.now(), state: 'sent', text: '', notice: 'outgoing-nudge' })
      this.opts.changed()
    }
    return result === 'ok' ? { ok: true } : { ok: false, reason: 'undelivered' }
  }

  markRead(target: unknown, lastId: unknown): void {
    if (typeof target !== 'string' || !target.startsWith('nwt:')) return
    const last = this.messages.findIndex(m => m.id === lastId && m.conversation === target)
    if (last < 0) return
    const uid = target.slice(4)
    const nums = this.messages.slice(0, last + 1).flatMap(m => {
      if (m.conversation !== target || !m.wireNumber) return []
      const readable = !m.parts || m.parts.some(p => p.kind === 'text' && p.text.length > 0 || p.kind === 'image' && p.state === 'ready')
      return readable ? [m.wireNumber] : []
    })
    if (nums.length) this.write('read', { uid, nums })
  }

  async send(target: unknown, text: unknown): Promise<NwtResult> {
    if (typeof text !== 'string' || !text.trim() || text.includes('\0') || [...text].length > 4096) return 'invalid-text'
    return this.sendMessage(target, text)
  }

  private async sendMessage(target: unknown, text: string, image?: { path: string; key: string; localKey: string }): Promise<NwtResult> {
    if (typeof target !== 'string' || !this.running) return 'disabled'
    const group = target.startsWith('group:') ? this.groups.get(target.slice(6)) : undefined
    const peer = this.contact(target)
    if (!(group?.state === 'joined' || isKnownNwtPeer(peer))) return 'disabled'
    const conversation = group ? target : identityKey(peer!.uid!), num = String(++this.counter), key = conversation + '/' + num
    const m: NwtMessage = { id: key, at: Date.now(), ip: peer?.ip ?? '', conversation, text, state: 'pending' }
    if (image) m.parts = [{ kind: 'image', key: image.localKey, state: 'ready' }]
    this.add(m)
    const result = image ? await this.request('sendImage', { target: conversation, path: image.path, key: image.key, num })
      : await this.request('text', { target: conversation, text, num })
    if (result === 'partial-group') m.state = 'partial'
    else if (result !== 'ok') {
      // Once handed to the endpoint, a lost reply or shutdown cannot prove that delivery failed.
      if (m.state === 'acknowledged' || result === 'network' || result === 'disabled') {
        if (m.state === 'pending') m.state = 'unconfirmed'
        this.opts.history?.()?.update(m)
      } else {
        this.messages = this.messages.filter(x => x !== m)
        this.opts.history?.()?.remove(m.id)
      }
    }
    else if (group) m.state = 'sent'
    else if (m.state === 'pending') this.acks.set(key, setTimeout(() => {
      m.state = 'unconfirmed'; this.opts.history?.()?.update(m); this.acks.delete(key); this.opts.changed()
    }, 8000))
    if (group && (result === 'ok' || result === 'partial-group')) this.opts.history?.()?.update(m)
    this.opts.changed()
    return result
  }
}
