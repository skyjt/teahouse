import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createConnection, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { NWT_MAX_INLINE_IMAGE_BYTES } from '../../../shared/nwt'
import { NwtSession } from './nwt'
import { NwtPublisher } from './publisher'
import { IPMSG, readIpmsg, writeIpmsg } from './ipmsg'
import { bindLoopbackPeer } from './test/loopback-peer'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEkAAAAAASUVORK5CYII=', 'base64')
const close: Array<() => Promise<unknown>> = []
afterEach(async () => { for (const fn of close.splice(0).reverse()) await fn() })

async function fileFixture() {
  const root = await mkdtemp(join(tmpdir(), 'nwt-publish-'))
  close.push(() => rm(root, { recursive: true, force: true }))
  const peer = await bindLoopbackPeer()
  close.push(() => new Promise<void>(resolve => peer.close(() => resolve())))
  const port = peer.address().port
  const session = new NwtSession({ identity: () => ({ nick: 'test', host: 'pc' }), changed: () => {}, bindAddress: '127.0.0.1', port, nativePort: 0 })
  close.push(() => session.setEnabled(false))
  session.changeTarget('127.0.0.2', true)
  await session.setEnabled(true)
  const packets: NonNullable<ReturnType<typeof readIpmsg>>[] = []
  peer.on('message', bytes => { const packet = readIpmsg(bytes); if (packet) packets.push(packet) })
  return { root, port, peer, session, packets }
}

async function pull(port: number, ip: string, number: string, offset = 0, host = '127.0.0.1'): Promise<Buffer> {
  const socket = createConnection({ port, host, localAddress: ip })
  const request = writeIpmsg('341', 'user', 'host', IPMSG.getFile, BigInt(number).toString(16) + ':0:' + offset.toString(16) + ':')
  socket.write(request.subarray(0, 5))
  socket.write(request.subarray(5))
  const chunks: Buffer[] = []
  for await (const chunk of socket) chunks.push(chunk)
  return Buffer.concat(chunks)
}

async function expectRefused(port: number, ip: string, number: string) {
  try {
    expect(await pull(port, ip, number)).toHaveLength(0)
  } catch (err) {
    if (!['ECONNRESET', 'ECONNABORTED', 'EPIPE'].includes((err as NodeJS.ErrnoException).code || '')) throw err
  }
}

it.runIf(process.platform === 'linux')('sends and receives files through the same pinned address as discovery', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nwt-pin-'))
  close.push(() => rm(root, { recursive: true, force: true }))
  const peer = await bindLoopbackPeer()
  close.push(() => new Promise<void>(resolve => peer.close(() => resolve())))
  const { port, address: remote } = peer.address()
  const local = '127.0.0.3' // not the loopback route's default source (127.0.0.1)
  let source: string | undefined
  const server = createServer(socket => {
    source = socket.remoteAddress
    socket.once('data', () => socket.end(png))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, remote, () => resolve())
  })
  close.push(() => new Promise<void>(resolve => server.close(() => resolve())))
  const session = new NwtSession({
    identity: () => ({ nick: '茶馆', host: 'tea' }), changed: vi.fn(), port, nativePort: 0,
    adapterAddress: () => local, interfaces: () => [{ address: local, netmask: '255.0.0.0' }]
  })
  close.push(() => session.setEnabled(false))
  await session.setEnabled(true)
  expect(session.isRunning(), session.enableIssue()).toBe(true)
  const send = (packet: Buffer) => peer.send(Buffer.concat([Buffer.from('1@shiyeline'), packet.subarray(1)]), port, local)
  send(writeIpmsg('71', 'user', 'pc', IPMSG.entry, '同事'))
  await expect.poll(() => session.canSendImage(remote)).toBe(true)
  send(writeIpmsg('72', 'user', 'pc', IPMSG.message | IPMSG.file, '', '0:test.png:' + png.length.toString(16) + ':1:1:\x07'))
  await expect.poll(() => session.snapshot().messages[0]?.file?.state).toBe('offered')
  const path = join(root, 'test.png')
  expect(await session.saveFile(session.snapshot().messages[0].id, async () => path)).toBe('ok')
  expect(source).toBe(local)
  expect(await readFile(path)).toEqual(png)
  expect(await session.offerFile(remote, path)).toBe('ok')
  const packet = session.snapshot().messages[1].id.split('/')[2]
  expect(await pull(port, remote, packet, 0, local)).toEqual(png)
  await expect.poll(() => session.snapshot().messages[1].file?.state).toBe('served')
})

it('serves the exact binary to the intended peer once, only for the advertised packet', async () => {
  const { root, port, session, packets } = await fileFixture()
  const file = join(root, '中英文.png')
  await writeFile(file, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff]))
  expect(await session.offerFile('127.0.0.2', file)).toBe('ok')
  await expect.poll(() => packets.some(p => !!(p.command & IPMSG.file))).toBe(true)
  const packet = packets.find(p => p.command & IPMSG.file)!
  expect(packet.group).toMatch(/^0:中英文\.png:6:/)
  await expectRefused(port, '127.0.0.3', packet.number)
  await expectRefused(port, '127.0.0.2', '99')
  expect(await pull(port, '127.0.0.2', packet.number)).toEqual(await readFile(file))
  await expect.poll(() => session.snapshot().messages[0].file?.state).toBe('served')
  await expectRefused(port, '127.0.0.2', packet.number)
})

it('offers a private PNG copy to an online IP Messenger peer and serves it once', async () => {
  const { port, peer, session, packets } = await fileFixture()
  const ip = '127.0.0.2'
  const image = new Uint8Array(png)
  expect(session.canSendImage(ip)).toBe(false)
  expect(await session.offerImageBytes(ip, image.buffer)).toBe('file-unavailable')
  peer.send(writeIpmsg('21', 'user', 'host', IPMSG.answer, 'test'), port, '127.0.0.1')
  await expect.poll(() => session.canSendImage(ip)).toBe(true)
  expect(await session.offerImageBytes(ip, image.buffer)).toBe('ok')
  image.fill(0)
  await expect.poll(() => packets.filter(p => p.command & IPMSG.file).length).toBe(1)
  const packet = packets.find(p => p.command & IPMSG.file)!
  const { file } = session.snapshot().messages[0]
  expect(file).toMatchObject({ name: expect.stringMatching(/^screenshot-\d+\.png$/), size: png.length, state: 'waiting' })
  expect(packet.group).toContain(`0:${file!.name}:${png.length.toString(16)}:`)
  await expectRefused(port, '127.0.0.3', packet.number)
  expect(await pull(port, ip, packet.number)).toEqual(png)
  await expect.poll(() => session.snapshot().messages[0].file?.state).toBe('served')
  await expectRefused(port, ip, packet.number)
  peer.send(writeIpmsg('22', 'user', 'host', IPMSG.exit, ''), port, '127.0.0.1')
  await expect.poll(() => session.canSendImage(ip)).toBe(false)
  expect(await session.offerImageBytes(ip, new Uint8Array(png).buffer)).toBe('file-unavailable')
})

it('refuses non-PNG, oversized and invalid screenshots without creating offers', async () => {
  const { port, peer, session } = await fileFixture()
  const ip = '127.0.0.2'
  peer.send(writeIpmsg('31', 'user', 'host', IPMSG.answer, 'test'), port, '127.0.0.1')
  await expect.poll(() => session.canSendImage(ip)).toBe(true)
  const tooWide = new Uint8Array(png)
  new DataView(tooWide.buffer).setUint32(16, 9000)
  const gif = new Uint8Array(Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'))
  for (const image of [null, new ArrayBuffer(0), new ArrayBuffer(8), gif.buffer, tooWide.buffer, new ArrayBuffer(NWT_MAX_INLINE_IMAGE_BYTES + 1)]) {
    expect(await session.offerImageBytes(ip, image)).toBe('image-unavailable')
  }
  expect(session.snapshot().messages).toHaveLength(0)
})

it('honors attachment offsets and revokes screenshots on peer release', async () => {
  const { port, peer, session, packets } = await fileFixture()
  const ip = '127.0.0.2'
  peer.send(writeIpmsg('41', 'user', 'host', IPMSG.answer, 'test'), port, '127.0.0.1')
  await expect.poll(() => session.canSendImage(ip)).toBe(true)
  for (let i = 0; i < 2; i++) expect(await session.offerImageBytes(ip, new Uint8Array(png).buffer)).toBe('ok')
  await expect.poll(() => packets.filter(p => p.command & IPMSG.file).length).toBe(2)
  const [first, second] = packets.filter(p => p.command & IPMSG.file)
  peer.send(writeIpmsg('42', 'user', 'host', IPMSG.releaseFiles, first.number), port, '127.0.0.1')
  await expect.poll(() => session.snapshot().messages[0].file?.state).toBe('declined')
  await expectRefused(port, ip, first.number)
  expect(await pull(port, ip, second.number, 8)).toEqual(png.subarray(8))
})

it('releases screenshot memory on cancellation and expiry without overbooking concurrent offers', async () => {
  const publisher = new NwtPublisher(0, '127.0.0.1')
  const ip = '127.0.0.2'
  const attachment = { name: 'screenshot.png', bytes: Buffer.alloc(NWT_MAX_INLINE_IMAGE_BYTES) }
  const changed = vi.fn()
  const offer = (packet: string) => publisher.offer(ip, packet, attachment, false, changed)
  await publisher.listen()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    await Promise.all([offer('1'), offer('2')])
    await expect(offer('3')).rejects.toThrow('offer-limit')
    expect(publisher.revoke(ip, '1', 'cancelled')).toBe(true)
    await offer('3')
    vi.advanceTimersByTime(10 * 60 * 1000)
    expect(changed.mock.calls).toEqual([['cancelled'], ['expired'], ['expired']])
    await Promise.all([offer('4'), offer('5')])
    await expect(offer('6')).rejects.toThrow('offer-limit')
  } finally {
    vi.useRealTimers()
    await publisher.close()
  }
})

it('revokes a removed target’s offer and supports an empty attachment', async () => {
  const { root, port, session, packets } = await fileFixture()
  const file = join(root, 'empty.txt')
  await writeFile(file, '')
  expect(await session.offerFile('127.0.0.2', file)).toBe('ok')
  await expect.poll(() => packets.filter(p => p.command & IPMSG.file).length).toBe(1)
  expect(await pull(port, '127.0.0.2', packets.find(p => p.command & IPMSG.file)!.number)).toHaveLength(0)
  await expect.poll(() => session.snapshot().messages[0].file?.state).toBe('served')
  await writeFile(file, 'next')
  expect(await session.offerFile('127.0.0.2', file)).toBe('ok')
  await expect.poll(() => packets.filter(p => p.command & IPMSG.file).length).toBe(2)
  const second = packets.filter(p => p.command & IPMSG.file)[1]
  session.changeTarget('127.0.0.2', false)
  await expectRefused(port, '127.0.0.2', second.number)
})


it('revokes only the original outgoing file on either official rejection format or a standard release', async () => {
  const { root, port, peer, session, packets } = await fileFixture()
  const path = join(root, '拒收.bin')
  await writeFile(path, 'decline this file')
  for (const [index, format] of ['classic', 'extended', 'standard'].entries()) {
    await session.offerFile('127.0.0.2', path)
    await expect.poll(() => packets.filter(p => p.command & IPMSG.file).length).toBe(index + 1)
    const number = packets.filter(p => p.command & IPMSG.file)[index].number
    const frame = format === 'classic' ? `1@shiyeline:91:peer:host:230:${number}0:\0`
      : format === 'extended' ? `5@shiyeline:92:peer:host:230:${BigInt(number).toString(16)}\x000\0`
      : `1:93:peer:host:97:${number}\0`
    peer.send(Buffer.from(frame), port, '127.0.0.1')
    await expect.poll(() => session.snapshot().messages[index].file?.state).toBe('declined')
    await expectRefused(port, '127.0.0.2', number)
  }
})
