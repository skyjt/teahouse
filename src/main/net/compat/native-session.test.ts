import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NativeSession } from './native-session'
import type { NwtHistory } from '../../store/nwt-history'
import { NWT_MAX_DIRECT_FILE_BYTES, nwtAvatarUrl, parseNwtAvatarUrl } from '../../../shared/nwt'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))

const uid = 'b'.repeat(32)
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEkAAAAAASUVORK5CYII=', 'base64')
const md5 = (data: Buffer) => createHash('md5').update(data).digest('hex')
let cleanup: (() => void) | undefined
afterEach(() => cleanup?.())

async function start(history?: NwtHistory, directReceiveDir?: () => { path: string; useDefault: boolean } | undefined,
  adapter?: { address: string; interfaces: () => { address: string; netmask: string }[] }) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough()
  })
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>)
  const session = new NativeSession({
    history: () => history, root: '.', groupFile: 'groups', identity: () => ({ uid: 'a'.repeat(32), nick: 'Test' }),
    interfaces: adapter?.interfaces ?? (() => []), adapterAddress: () => adapter?.address,
    changed: vi.fn(), onNudge: vi.fn(), directReceiveDir
  })
  const commands: Record<string, unknown>[] = []
  child.stdin.on('data', chunk => commands.push(JSON.parse(chunk.toString())))
  const event = (data: object) => child.stdout.write(JSON.stringify(data) + '\n')
  function image(key: string, bytes: Buffer) {
    for (let offset = 0; offset < bytes.length; offset += 49152) {
      event({ event: 'imageChunk', uid, key, size: bytes.length, offset, data: bytes.subarray(offset, offset + 49152).toString('base64') })
    }
    event({ event: 'image', uid, key, size: bytes.length })
  }
  const opening = session.setEnabled(true)
  await Promise.resolve()
  event({ event: 'ready' })
  await opening
  event({ event: 'peer', uid, ip: '192.0.2.1', name: 'NWT', file: true })
  cleanup = () => child.emit('close')
  return { session, event, image, commands, close: cleanup }
}

describe('native presence', () => {
  it('pins the native endpoint and refreshes only the selected subnet', async () => {
    const selected = { address: '192.0.2.10', netmask: '255.255.255.0' }
    const other = { address: '198.51.100.10', netmask: '255.255.255.0' }
    const interfaces = [other, selected]
    const { session, commands } = await start(undefined, undefined, { address: selected.address, interfaces: () => interfaces })
    expect(commands[0]).toMatchObject({ bind: selected.address, listenBroadcast: true, interfaces: [selected] })
    expect(session.changeTarget(other.address, true)).toBe('invalid-target')
    session.refresh()
    expect(commands.at(-2)).toMatchObject({ op: 'configure', interfaces: [selected] })
    interfaces.pop()
    session.refresh()
    expect(commands.at(-1)).toEqual({ op: 'stop' })
    expect(session.snapshot()).toMatchObject({ running: false, error: 'network' })
  })

  it('stops a pinned native endpoint if only its broadcast subnet changes', async () => {
    const selected = { address: '192.0.2.10', netmask: '255.255.255.0' }
    const { session, commands } = await start(undefined, undefined, { address: selected.address, interfaces: () => [selected] })
    selected.netmask = '255.255.255.128'
    session.configure()
    expect(commands.at(-1)).toEqual({ op: 'stop' })
    expect(session.enableIssue()).toBe('compat-start-failed')
  })

  it('never starts a wildcard helper when the selected address is unavailable', async () => {
    const calls = vi.mocked(spawn).mock.calls.length
    for (const address of ['', '192.0.2.99']) {
      const session = new NativeSession({
        root: '.', groupFile: 'groups', identity: () => ({ uid, nick: 'Test' }), changed: vi.fn(), onNudge: vi.fn(),
        interfaces: () => [{ address: '192.0.2.1', netmask: '255.255.255.0' }], adapterAddress: () => address
      })
      await session.setEnabled(true)
      expect(session.isRunning()).toBe(false)
      expect(session.enableIssue()).toBe('compat-start-failed')
    }
    expect(vi.mocked(spawn).mock.calls).toHaveLength(calls)
  })

  it('hydrates old contacts in batches and publishes only changed identities during a warm refresh', async () => {
    const profiles = Array.from({ length: 1000 }, (_, i) => ({
      uid: (i + 1).toString(16).padStart(32, '0'), ip: `198.18.${i >> 8}.${i & 255}`, name: `同事 ${i}`,
      client: 'nwt', online: false, group: '', seen: 1, supportsFile: true, supportsGroup: true, supportsNudge: false
    }))
    const history = { list: vi.fn(() => profiles.map(contact => ({ contact }))), contact: vi.fn(), findContact: vi.fn() }
    const { session, event, commands } = await start(history as unknown as NwtHistory)
    const saved = profiles[999], before = session.snapshot()
    expect(before.peers.find(p => p.uid === saved.uid)).toMatchObject({ name: saved.name, online: false, presencePending: true })
    expect(commands[0].cacheBatches).toBe(4)
    expect(commands.filter(c => c.op === 'cacheContacts').flatMap(c => c.contacts)).toHaveLength(1000)
    history.contact.mockClear()
    event({ event: 'present', uid: saved.uid, ip: saved.ip })
    expect(session.snapshot(before.peersRevision).peers).toEqual([expect.objectContaining({ name: saved.name, online: true })])
    expect(history.contact).not.toHaveBeenCalled()
    session.refresh()
    expect(commands.slice(-2).map(c => c.op)).toEqual(['configure', 'refreshPresence'])
    expect(history.list).toHaveBeenCalledTimes(1)
    session.openContact('nwt:' + saved.uid)
    expect(commands.at(-1)).toMatchObject({ op: 'openPeer', uid: saved.uid })
    event({ event: 'peer', uid: saved.uid, ip: saved.ip, name: '新昵称', file: true, groupChat: true })
    expect(history.contact).toHaveBeenCalledTimes(1)
    event({ event: 'peer', uid: saved.uid, ip: saved.ip, name: '新昵称', file: true, groupChat: true })
    expect(history.contact).toHaveBeenCalledTimes(1)
  })
  it('distinguishes a discovery reply from a named, two-way session and preserves the nickname on reconnect', async () => {
    const { session, event } = await start()
    const other = 'c'.repeat(32)
    const discovered = { event: 'discovered', uid: other, ip: '192.0.2.30' }
    const peer = () => session.snapshot().peers.find(p => p.uid === other)
    event(discovered)
    expect(peer()).toMatchObject({ name: discovered.ip, profilePending: true, online: false })
    event({ ...discovered, event: 'peer', name: '张明', groupChat: true })
    event(discovered)
    expect(peer()).toMatchObject({ name: '张明', online: true, profilePending: false, supportsGroup: true })
    event({ event: 'offline', uid: other })
    expect(peer()).toMatchObject({ online: false, profilePending: false })
    event({ ...discovered, ip: '192.0.2.31' })
    expect(peer()).toMatchObject({ name: '张明', ip: '192.0.2.31', online: false, profilePending: true })
  })
})

describe('native received files', () => {
  it('keeps completed cards separate when Classic reuses a task and a previous picker is still open', async () => {
    const { session, event, commands } = await start()
    const offer = { event: 'file', uid, ip: '192.0.2.1', key: 'task/1', name: '同名.txt', size: 10, state: 'offered', direction: 'in' }
    event(offer)
    event(offer)
    const [first] = session.snapshot().messages
    expect(session.snapshot().messages).toHaveLength(1)
    let choose!: (value: string) => void
    const saving = session.saveFile(first.id, () => new Promise(resolve => { choose = resolve }))
    event({ event: 'fileState', key: offer.key, state: 'saved', savedName: '同名 (1).txt' })
    event(offer)
    const [previous, next] = session.snapshot().messages
    expect(previous.file).toMatchObject({ name: '同名 (1).txt', state: 'saved' })
    expect(next.id).not.toBe(previous.id)
    expect(next.file?.state).toBe('offered')
    choose('/chosen.txt')
    expect(await saving).toBe('file-unavailable')
    expect(await session.declineFile(first.id)).toBe('file-unavailable')
    expect(commands.some(c => c.op === 'save' || c.op === 'decline')).toBe(false)
  })
})

describe('内网通私聊文件直发', () => {
  const peer = { event: 'peer', uid, ip: '192.0.2.1', name: '张明', file: true, directFile: true }
  const key = 'native-file/out/' + uid + '/12'
  const offer = { event: 'file', uid, ip: peer.ip, key, name: '报表.csv', size: 100, state: 'waiting', direction: 'out' }

  it('只使用当前连接和对应的单聊文件，权限变化即时生效', async () => {
    const { session, event, commands } = await start()
    event(offer)
    const [m] = session.snapshot().messages
    expect(await session.directFile(m.id)).toBe('direct-unavailable')
    event(peer)
    const snapshot = session.snapshot()
    expect(snapshot.peers[0].supportsDirectFile).toBe(true)
    event({ ...peer, directFile: false })
    expect(session.snapshot(snapshot.peersRevision).peers[0].supportsDirectFile).toBe(false)
    expect(await session.directFile(m.id)).toBe('direct-unavailable')
    event(peer)
    event({ event: 'offline', uid })
    expect(await session.directFile(m.id)).toBe('direct-unavailable')
    event({ event: 'present', uid, ip: peer.ip })
    expect(await session.directFile(m.id)).toBe('direct-unavailable')
    event({ ...peer, ip: '192.0.2.2' })
    expect(await session.directFile(m.id)).toBe('direct-unavailable')
    event({ ...peer, file: false })
    expect(await session.directFile(m.id)).toBe('direct-unavailable')
    expect(commands.some(c => c.op === 'direct')).toBe(false)
  })

  it('同一文件只发送一次请求，成功回包不会标成已保存，仍可取消', async () => {
    const { session, event, commands } = await start()
    event(peer)
    event({ ...offer, size: NWT_MAX_DIRECT_FILE_BYTES })
    const [m] = session.snapshot().messages
    const sent = session.directFile(m.id)
    const second = session.directFile(m.id)
    const direct = commands.at(-1)!
    expect(direct).toEqual({ op: 'direct', req: expect.any(Number), key })
    event({ event: 'reply', req: direct.req, result: 'ok' })
    expect(await Promise.all([sent, second])).toEqual(['ok', 'ok'])
    expect(await session.directFile(m.id)).toBe('ok')
    expect(commands.filter(c => c.op === 'direct')).toHaveLength(1)
    expect(m.file).toMatchObject({ state: 'waiting', directRequested: true })
    const cancelled = session.cancelFile(m.id)
    expect(commands.at(-1)).toMatchObject({ op: 'cancel', key })
    event({ event: 'fileState', key, state: 'cancelled' })
    event({ event: 'reply', req: commands.at(-1)!.req, result: 'ok' })
    expect(await cancelled).toBe('ok')
    expect(m.file?.directRequested).toBeUndefined()
    expect(await session.directFile(m.id)).toBe('file-unavailable')
  })

  it('超限、收到的邀请和未知 ID 不能直发', async () => {
    const { session, event, commands } = await start()
    event(peer)
    event({ ...offer, size: NWT_MAX_DIRECT_FILE_BYTES + 1 })
    event({ ...offer, key: 'in/12', state: 'offered', direction: 'in' })
    const [huge, incoming] = session.snapshot().messages
    expect(await session.directFile(huge.id)).toBe('direct-unavailable')
    expect(await session.directFile(incoming.id)).toBe('file-unavailable')
    expect(await session.directFile(key)).toBe('file-unavailable')
    expect(commands.some(c => c.op === 'direct')).toBe(false)
  })

  it('直发失败仍能重试，任务号复用时迟到的回包不影响新文件', async () => {
    const { session, event, commands } = await start()
    event(peer)
    event(offer)
    const [first] = session.snapshot().messages
    const attempt = session.directFile(first.id)
    event({ event: 'reply', req: commands.at(-1)!.req, result: 'network' })
    expect(await attempt).toBe('network')
    expect(first.file?.directRequested).toBeUndefined()
    const retry = session.directFile(first.id)
    const req = commands.at(-1)!.req
    event({ event: 'fileState', key, state: 'served' })
    event(offer)
    event({ event: 'reply', req, result: 'ok' })
    await retry
    const [, next] = session.snapshot().messages
    expect(commands.filter(c => c.op === 'direct')).toHaveLength(2)
    expect(first.file?.state).toBe('served')
    expect(next.file).toEqual({ name: offer.name, size: offer.size, state: 'waiting' })
  })

  it('进度只更新内存，忽略倒退、越界和结束后的事件，未结束时不能重复直发', async () => {
    const history = { list: () => [], add: vi.fn(), update: vi.fn(), contact: vi.fn(), findContact: vi.fn() }
    const { session, event } = await start(history as unknown as NwtHistory)
    event(peer)
    event(offer)
    const [m] = session.snapshot().messages
    for (const transferred of [0, 52, 19, 200, 77.2, -1]) event({ event: 'fileProgress', key, transferred })
    expect(m.file?.transferred).toBe(52)
    expect(await session.directFile(m.id)).toBe('direct-unavailable')
    expect(history.update).not.toHaveBeenCalled()
    event({ event: 'fileState', key, state: 'served' })
    event({ event: 'fileProgress', key, transferred: 98 })
    expect(m.file).toEqual({ name: offer.name, size: offer.size, state: 'served' })
    expect(history.update).toHaveBeenCalledTimes(1)
  })

  it('默认位置才自动建目录，每次接收前重新核对开关和保存位置', async () => {
    let directory: { path: string; useDefault: boolean } | undefined = { path: '/docs/teahouse', useDefault: true }
    const { session, event, commands } = await start(undefined, () => directory)
    expect(commands[0]).toMatchObject({ directReceiveDir: directory.path, createDirectDir: true })
    directory = { path: '/custom', useDefault: false }
    session.configure()
    expect(commands.at(-1)).toMatchObject({ directReceiveDir: '/custom', createDirectDir: false })
    const request = { event: 'directFileRequest', key: 'native-file/in/' + uid + '/12', uid, token: 'c'.repeat(32) }
    event(request)
    expect(commands.at(-1)).toMatchObject({ op: 'answerDirectFile', directory: '/custom' })
    directory = undefined
    event(request)
    expect(commands.at(-1)).toMatchObject({ op: 'answerDirectFile', directory: '' })
    session.configure()
    expect(commands.at(-1)).toMatchObject({ directReceiveDir: '', createDirectDir: false })
  })
})

describe('native contact photos', () => {
  it('retrieves only the current published photo on demand and shares it between views', async () => {
    const { session, event, commands } = await start()
    const digest = md5(png)
    const profile = { event: 'peer', uid, ip: '192.0.2.1', name: 'NWT', file: true }
    event({ ...profile, avatar: digest })
    const [peer] = session.snapshot().peers
    expect(parseNwtAvatarUrl(nwtAvatarUrl(peer))).toEqual({ uid, digest })
    expect(parseNwtAvatarUrl(nwtAvatarUrl(peer) + '/extra')).toBeNull()
    expect(commands.some(c => c.op === 'loadAvatar')).toBe(false)
    await expect(session.readAvatar('d'.repeat(32), digest)).resolves.toBeNull()
    const first = session.readAvatar(uid, digest)
    const again = session.readAvatar(uid, digest)
    expect(commands.filter(c => c.op === 'loadAvatar')).toEqual([{ op: 'loadAvatar', uid, key: digest }])
    event({ event: 'avatar', uid, key: digest, data: png.toString('base64') })
    expect((await first)?.data).toEqual(png)
    expect(await again).toEqual({ mimeType: 'image/png', data: png })
    event({ event: 'offline', uid })
    expect((await session.readAvatar(uid, digest))?.data).toEqual(png)
    event({ ...profile, avatar: null })
    expect(nwtAvatarUrl(session.snapshot().peers[0])).toBe('')
    await expect(session.readAvatar(uid, digest)).resolves.toBeNull()
  })

  it('discards stale, mismatched and oversized photos without creating chat messages', async () => {
    const { session, event } = await start()
    const profile = (digest: string) => event({ event: 'peer', uid, ip: '192.0.2.1', name: 'NWT', avatar: digest })
    const first = md5(png), second = '2'.repeat(32)
    profile(first)
    const stale = session.readAvatar(uid, first)
    profile(second)
    await expect(stale).resolves.toBeNull()
    const current = session.readAvatar(uid, second)
    event({ event: 'avatar', uid, key: first, data: png.toString('base64') })
    event({ event: 'avatar', uid, key: second, data: png.toString('base64') })
    await expect(current).resolves.toBeNull()
    const tooBig = Buffer.alloc(128 * 1024 + 1)
    png.copy(tooBig)
    const digest = md5(tooBig)
    profile(digest)
    const oversized = session.readAvatar(uid, digest)
    event({ event: 'avatar', uid, key: digest, data: tooBig.toString('base64') })
    await expect(oversized).resolves.toBeNull()
    expect(session.snapshot().messages).toEqual([])
  })
})

it('keeps private and group recall requests as notices without replaying content or issuing read receipts', async () => {
  const { session, event, commands } = await start()
  const gid = 'c'.repeat(32)
  event({ event: 'message', uid, num: '1', stamp: '1', text: 'initial' })
  const recall = { event: 'message', uid, notice: 'native-recall-request', text: 'original',
    parts: [{ kind: 'image', key: md5(png) }] }
  event({ ...recall, num: '2', stamp: '2' })
  event({ ...recall, gid, num: '3', stamp: '3' })
  const [initial, direct, group] = session.snapshot().messages
  expect(initial.text).toBe('initial')
  expect(direct).toMatchObject({ notice: recall.notice, text: '', conversation: 'nwt:' + uid })
  expect(group).toMatchObject({ notice: recall.notice, text: '', conversation: 'group:' + gid, senderUid: uid })
  expect(commands.some(c => c.op === 'loadImage')).toBe(false)
  session.markRead(direct.conversation, direct.id)
  expect(commands.at(-1)).toEqual({ op: 'read', uid, nums: ['1'] })
})

it('retains native link offsets in code points and ignores invalid ranges without losing the text', async () => {
  const { session, event } = await start()
  const text = "😀SELECT 'https://example.org';"
  const startAt = 9, end = [...text].length - 2
  const ranges = [
    [[startAt, end]], [[-1, 1]], [[1, 1]], [[0, end + 3]],
    [[0, 12], [10, end]], [[0, 1.5]], ['bad']
  ]
  ranges.forEach((linkRanges, i) => event({
    event: 'message', uid, num: String(i + 1), stamp: String(i), text,
    parts: [{ kind: 'text', text, linkRanges }]
  }))
  const [first, ...others] = session.snapshot().messages
  expect(first.parts).toEqual([{ kind: 'text', text, linkRanges: ranges[0] }])
  for (const m of others) expect(m.parts).toEqual([{ kind: 'text', text }])
})

describe('native inline pictures', () => {
  it('keeps one message and one load for repeated images, including after delivery', async () => {
    const { session, event, image, commands } = await start()
    const digest = md5(png), key = uid + '/' + digest
    const parts = [{ kind: 'text', text: '中 A' }, { kind: 'image', key: digest }, { kind: 'image', key: digest }]
    const incoming = (num: string) => event({ event: 'message', uid, gid: null, num, stamp: num, text: '中 A', parts })
    incoming('10')
    const [m] = session.snapshot().messages
    expect(m.parts?.map(p => p.kind)).toEqual(['text', 'image', 'image'])
    expect(m.parts?.[1]).toMatchObject({ kind: 'image', state: 'loading', key })
    expect(session.readImage(key)).toBeNull()
    image(digest, png)
    incoming('11')
    expect(session.snapshot().messages).toHaveLength(2)
    expect(commands.filter(c => c.op === 'loadImage')).toEqual([{ op: 'loadImage', uid, key: digest }])
    expect(m.parts?.slice(1)).toMatchObject(Array(2).fill({ kind: 'image', state: 'ready', key }))
    expect(Buffer.from(session.readImage(key)!.bytes)).toEqual(png)
    expect(session.readImage(key)?.mime).toBe('image/png')
    session.markRead('nwt:' + uid, m.id)
    expect(commands.at(-1)).toEqual({ op: 'read', uid, nums: ['10'] })
  })

  it('navigates image occurrences in their own conversation and skips unavailable originals', async () => {
    const { session, event, image } = await start()
    const digest = md5(png)
    const parts = [{ kind: 'image', key: digest }, { kind: 'image', key: '0'.repeat(32) }, { kind: 'image', key: digest }]
    const message = { event: 'message', uid, text: '', parts }
    event({ ...message, num: '1', stamp: '1' })
    image(digest, png)
    event({ ...message, gid: 'b'.repeat(32), num: '2', stamp: '2' })
    const [direct, group] = session.snapshot().messages
    const ids = (m: typeof direct) => m.parts!.flatMap(p => p.kind === 'image' ? [p.viewerId!] : [])
    const [first, missing, last] = ids(direct)
    const groupFirst = ids(group)[0]
    expect(new Set([first, missing, last, groupFirst]).size).toBe(4)
    expect(session.viewerImage(first)).toMatchObject({ bytes: png, mime: 'image/png', conversation: direct.conversation })
    expect(session.viewerImage(missing)).toBeNull()
    expect(session.viewerImage('../' + first)).toBeNull()
    expect(session.viewerNeighbors(first, direct.conversation!)).toEqual({ previous: null, next: last })
    expect(session.viewerNeighbors(last, direct.conversation!)).toEqual({ previous: first, next: null })
    expect(session.viewerNeighbors(groupFirst, group.conversation!)).toEqual({ previous: null, next: ids(group)[2] })
  })

  it('defers a picture-only read receipt until an image is available', async () => {
    const { session, event, image, commands } = await start()
    const key = md5(png)
    event({ event: 'message', uid, num: '18', stamp: '2', text: '', parts: [{ kind: 'image', key }] })
    const [m] = session.snapshot().messages
    session.markRead('nwt:' + uid, m.id)
    expect(commands.some(c => c.op === 'read')).toBe(false)
    image(key, png)
    session.markRead('nwt:' + uid, m.id)
    expect(commands.at(-1)).toEqual({ op: 'read', uid, nums: ['18'] })
  })

  it('preserves captions on invalid image bytes and terminates outstanding loads when the helper closes', async () => {
    const { session, event, image, commands, close } = await start()
    const first = md5(png), second = '2'.repeat(32)
    event({ event: 'message', uid, num: '20', stamp: '1', text: 'beforeafter', parts: [
      { kind: 'text', text: 'before' }, { kind: 'image', key: first }, { kind: 'image', key: second }, { kind: 'text', text: 'after' }
    ] })
    image(first, Buffer.from('not this picture'))
    expect(commands.at(-1)).toEqual({ op: 'imageUnsupported', uid, key: first })
    close()
    expect(session.snapshot().messages[0].parts).toMatchObject([
      { kind: 'text', text: 'before' }, { kind: 'image', key: uid + '/' + first, state: 'failed', reason: 'checksum' },
      { kind: 'image', key: uid + '/' + second, state: 'failed', reason: 'transfer' }, { kind: 'text', text: 'after' }
    ])
    expect(session.readImage(uid + '/' + first)).toBeNull()
  })

  it('retries an offered picture in place when its sender becomes reachable', async () => {
    const { session, event, image, commands } = await start()
    const digest = md5(png), key = uid + '/' + digest
    expect(session.retryImage(key)).toBe('disabled')
    event({ event: 'message', uid, num: '30', stamp: '8', text: '', parts: [{ kind: 'image', key: digest }] })
    expect(session.retryImage(key)).toBe('disabled')
    event({ event: 'image', uid, key: digest, reason: 'unreachable', port: 9013 })
    expect(session.retryImage(key)).toBe('ok')
    expect(session.snapshot().messages[0].parts).toMatchObject([{ kind: 'image', key, state: 'loading' }])
    expect(session.retryImage(key)).toBe('disabled')
    image(digest, png)
    expect(session.snapshot().messages).toHaveLength(1)
    expect(session.snapshot().messages[0].parts?.[0]).toMatchObject({ state: 'ready' })
    expect(commands.filter(c => c.op === 'loadImage')).toHaveLength(2)
    expect(session.retryImage(key)).toBe('disabled')
  })

  it('stages confirmed clipboard bytes privately, sends one image command and removes them after reply', async () => {
    const { session, event, commands } = await start()
    const bytes = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer
    const pending = session.offerImageBytes('nwt:' + uid, bytes)
    await vi.waitFor(() => expect(commands.some(c => c.op === 'sendImage')).toBe(true))
    const command = commands.find(c => c.op === 'sendImage') as Record<string, unknown> | undefined
    expect(command).toMatchObject({ op: 'sendImage', target: 'nwt:' + uid, key: md5(png) })
    const path = String(command?.path)
    expect(path).toContain('teahouse-nwt-image-')
    expect(path).toMatch(/clipboard\.png$/)
    expect(await readFile(path)).toEqual(png)
    event({ event: 'reply', req: command?.req, result: 'ok' })
    await expect(pending).resolves.toBe('ok')
    expect(existsSync(path)).toBe(false)
    const outgoing = session.snapshot().messages.at(-1)
    expect(outgoing?.parts).toMatchObject([{ kind: 'image', key: 'a'.repeat(32) + '/' + md5(png), state: 'ready' }])
    expect(commands.filter(c => c.op === 'sendImage')).toHaveLength(1)
  })

  it('sends confirmed clipboard bytes to a joined native group target', async () => {
    const { session, event, commands } = await start()
    const gid = 'd'.repeat(32)
    event({ event: 'group', id: gid, owner: uid, name: 'QA group', state: 'joined', members: [
      { id: 'a'.repeat(32), name: 'Test' }, { id: uid, name: 'NWT' }
    ] })
    const bytes = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer
    const pending = session.offerImageBytes('group:' + gid, bytes)
    await vi.waitFor(() => expect(commands.some(c => c.op === 'sendImage')).toBe(true))
    const command = commands.find(c => c.op === 'sendImage') as Record<string, unknown> | undefined
    expect(command).toMatchObject({ op: 'sendImage', target: 'group:' + gid, key: md5(png) })
    event({ event: 'reply', req: command?.req, result: 'partial-group' })
    await expect(pending).resolves.toBe('partial-group')
    expect(session.snapshot().messages.at(-1)).toMatchObject({ conversation: 'group:' + gid, state: 'partial' })
  })

  it('rejects empty, non-image and unavailable-target clipboard image bytes without a helper command', async () => {
    const { session, event, commands } = await start()
    const before = commands.filter(c => c.op === 'sendImage').length
    await expect(session.offerImageBytes('nwt:' + uid, new ArrayBuffer(0))).resolves.toBe('image-unavailable')
    const text = new TextEncoder().encode('not an image').buffer as ArrayBuffer
    await expect(session.offerImageBytes('nwt:' + uid, text)).resolves.toBe('image-unavailable')
    const bytes = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer
    await expect(session.offerImageBytes('nwt:' + 'c'.repeat(32), bytes)).resolves.toBe('file-unavailable')
    event({ event: 'peer', uid, ip: '192.0.2.1', name: 'NWT', file: false })
    await expect(session.offerImageBytes('nwt:' + uid, bytes)).resolves.toBe('file-unavailable')
    event({ event: 'offline', uid })
    await expect(session.offerImageBytes('nwt:' + uid, bytes)).resolves.toBe('file-unavailable')
    expect(commands.filter(c => c.op === 'sendImage')).toHaveLength(before)
  })

  it('only exposes a fully assembled image and retains the advertised port on connection failure', async () => {
    const { session, event, image } = await start()
    const bytes = Buffer.concat([png, Buffer.alloc(8 * 1024 * 1024)])
    const key = md5(bytes)
    const incoming = (num: string, key: string) => event({ event: 'message', uid, num, stamp: num, text: '', parts: [{ kind: 'image', key }] })
    incoming('31', key)
    event({ event: 'imageChunk', uid, key, size: bytes.length, offset: 49152, data: bytes.subarray(49152, 98304).toString('base64') })
    event({ event: 'image', uid, key, size: bytes.length })
    expect(session.readImage(uid + '/' + key)).toBeNull()
    expect(session.snapshot().messages[0].parts?.[0]).toMatchObject({ state: 'failed', reason: 'transfer' })
    incoming('32', key)
    image(key, bytes)
    expect(Buffer.from(session.readImage(uid + '/' + key)!.bytes).equals(bytes)).toBe(true)
    const missing = 'a'.repeat(32)
    incoming('33', missing)
    event({ event: 'image', uid, key: missing, reason: 'connect', port: 9500 })
    expect(session.snapshot().messages[2].parts?.[0]).toMatchObject({ state: 'failed', reason: 'connect', port: 9500 })
  })
})
