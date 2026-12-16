import { createSocket, type Socket as UdpSocket } from 'node:dgram'
import { createServer, type Server } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NwtSession } from './nwt'
import { afterLoopbackClose, bindLoopbackPeer } from './test/loopback-peer'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn() })

async function closeUdp(socket: UdpSocket): Promise<void> {
  await new Promise<void>(resolve => socket.close(() => resolve()))
  await afterLoopbackClose()
}

async function closeTcp(server: Server): Promise<void> {
  await new Promise<void>(resolve => server.close(() => resolve()))
  await afterLoopbackClose()
}

// Windows may hand UDP a port excluded for TCP. Probe both transports on 127.0.0.1
// and retain the peer on 127.0.0.2 so parallel compatibility fixtures avoid this port.
async function sessionPort(): Promise<number> {
  const peer = await bindLoopbackPeer()
  cleanup.push(() => closeUdp(peer))
  return peer.address().port
}

async function bindUdp(port: number, address = '127.0.0.1'): Promise<UdpSocket> {
  const socket = createSocket('udp4')
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject)
    socket.bind(port, address, () => resolve())
  })
  cleanup.push(() => new Promise<void>(resolve => {
    try { socket.close(() => resolve()) } catch { resolve() }
  }))
  return socket
}

async function listenTcp(port: number): Promise<Server> {
  const server = createServer(socket => socket.destroy())
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve())
  })
  cleanup.push(() => new Promise<void>(resolve => {
    if (!server.listening) { resolve(); return }
    server.close(() => resolve())
  }))
  return server
}

function sessionFor(port: number): NwtSession {
  const session = new NwtSession({
    identity: () => ({ nick: '启动测试', host: 'startup-test' }),
    changed: vi.fn(),
    bindAddress: '127.0.0.1',
    port,
    nativePort: 0,
    interfaces: () => []
  })
  cleanup.push(() => session.setEnabled(false))
  return session
}

describe('legacy compatibility atomic startup', () => {
  it.runIf(process.platform === 'linux')('rolls back both port pairs if the last broadcast bind fails', async () => {
    const port = await sessionPort()
    const nativePort = await sessionPort()
    const address = '127.0.0.1', broadcast = '127.255.255.255'
    const blocked = await bindUdp(nativePort, broadcast)
    const session = new NwtSession({
      identity: () => ({ nick: '启动测试', host: 'startup-test' }), changed: vi.fn(), port, nativePort,
      adapterAddress: () => address, interfaces: () => [{ address, netmask: '255.0.0.0' }]
    })
    cleanup.push(() => session.setEnabled(false))
    await session.setEnabled(true)
    expect(session.enableIssue()).toBe('udp-9011-busy')
    expect(session.isRunning()).toBe(false)
    await closeUdp(await bindUdp(port, address))
    await closeUdp(await bindUdp(port, broadcast))
    await closeUdp(await bindUdp(nativePort, address))
    await closeUdp(blocked)
    await session.setEnabled(true)
    expect(session.isRunning(), session.enableIssue()).toBe(true)
  })

  it('fails closed on a UDP collision without leaking the primary socket, then retries cleanly', async () => {
    const port = await sessionPort()
    const blocker = await bindUdp(port)
    const session = sessionFor(port)
    await session.setEnabled(true)
    expect(session.snapshot()).toMatchObject({ running: false, error: 'port-busy' })
    expect(session.enableIssue()).toBe('udp-2425-busy')

    await closeUdp(blocker)
    const probe = await bindUdp(port)
    await closeUdp(probe)

    await session.setEnabled(true)
    expect(session.snapshot(), session.enableIssue()).toMatchObject({ running: true, error: '' })
    expect(session.enableIssue()).toBeUndefined()
    await session.setEnabled(false)
    expect(session.snapshot().running).toBe(false)
    await session.setEnabled(true)
    expect(session.snapshot().running).toBe(true)
  })

  it('fails closed on a TCP collision after UDP acquisition and releases every acquired handle', async () => {
    const port = await sessionPort()
    const blocker = await listenTcp(port)
    const session = sessionFor(port)

    await session.setEnabled(true)
    expect(session.snapshot()).toMatchObject({ running: false, error: 'port-busy' })
    expect(session.enableIssue()).toBe('tcp-2425-busy')

    const probe = await bindUdp(port)
    await closeUdp(probe)
    await closeTcp(blocker)
    await session.setEnabled(true)
    expect(session.snapshot(), session.enableIssue()).toMatchObject({ running: true, error: '' })
    expect(session.enableIssue()).toBeUndefined()
  })

  it('detaches the startup error listener and cleans up after a post-bind socket failure', async () => {
    const port = await sessionPort()
    const session = sessionFor(port)
    await session.setEnabled(true)
    expect(session.snapshot().running).toBe(true)

    const socket = (session as unknown as { socket: UdpSocket }).socket
    socket.emit('error', Object.assign(new Error('network failure'), { code: 'ENETDOWN' }))
    await vi.waitFor(() => expect(session.snapshot().running).toBe(false))
    expect(session.snapshot().error).toBe('network')
    expect(session.enableIssue()).toBe('compat-start-failed')

    await session.setEnabled(true)
    expect(session.snapshot(), session.enableIssue()).toMatchObject({ running: true, error: '' })
    expect(session.enableIssue()).toBeUndefined()
  })
})
