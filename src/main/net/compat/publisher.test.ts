import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createSocket } from 'node:dgram'
import { NwtSession } from './nwt'
import { IPMSG, readIpmsg, writeIpmsg } from './ipmsg'

const close: Array<() => Promise<unknown>> = []
afterEach(async () => { for (const fn of close.splice(0).reverse()) await fn() })

async function fileFixture() {
  const root = await mkdtemp(join(tmpdir(), 'nwt-publish-'))
  close.push(() => rm(root, { recursive: true, force: true }))
  const peer = createSocket('udp4')
  await new Promise<void>(resolve => peer.bind(0, '127.0.0.2', resolve))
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

async function pull(port: number, ip: string, number: string, offset = 0): Promise<Buffer> {
  const socket = createConnection({ port, host: '127.0.0.1', localAddress: ip })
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
