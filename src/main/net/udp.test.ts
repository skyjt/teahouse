import type { RemoteInfo } from 'node:dgram'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MSG_TYPES } from '../../shared/protocol'
import { encode, makeEnvelope } from './codec'
import { UdpChannel } from './udp'

it('端口 0 返回实际绑定端口，并用于回环广播', async () => {
  const channels = Array.from({ length: 2 }, () =>
    new UdpChannel({ port: 0, bindAddress: '127.0.0.1', broadcastTargets: ['127.0.0.1'] })
  )
  try {
    await Promise.all(channels.map(channel => channel.start()))
    expect(channels.every(channel => channel.port > 0)).toBe(true)
    expect(new Set(channels.map(channel => channel.port)).size).toBe(channels.length)
    const udp = channels[0]
    const received = vi.fn()
    udp.on('envelope', received)
    const env = makeEnvelope(MSG_TYPES.presence, 'loopback', { seq: 1, profileRev: 1 })
    udp.broadcast(env)
    await expect.poll(() => received.mock.calls.length).toBe(1)
    expect(received.mock.calls[0][0]).toEqual(env)
    expect(received.mock.calls[0][2].port).toBe(udp.port)
  } finally {
    await Promise.all(channels.map(channel => channel.stop()))
  }
  expect(channels.every(channel => channel.port === 0)).toBe(true)
})

it('选中网卡时只广播到选定子网，点对点网卡不发广播，失效时不创建全网监听', async () => {
  const env = makeEnvelope(MSG_TYPES.presence, 'local-example', { seq: 1, profileRev: 1 })
  for (const netmask of ['255.255.254.0', '255.255.255.255']) {
    const udp = new UdpChannel({ port: 17878, adapter: { address: '192.0.2.15', netmask } })
    const send = vi.spyOn(udp, 'send').mockImplementation(() => {})
    udp.broadcast(env)
    expect(send.mock.calls).toEqual(netmask.endsWith('.0') ? [[env, '192.0.3.255', 17878]] : [])
  }
  const unavailable = new UdpChannel({ port: 0, bindAddress: '' })
  await expect(unavailable.start()).rejects.toThrow('adapter-unavailable')
  expect(unavailable.port).toBe(0)
})

it.runIf(process.platform === 'linux')('固定单播地址后仍能接收定向广播，回复保留选定 IP 和端口', async () => {
  const a = new UdpChannel({ port: 0, adapter: { address: '127.0.0.1', netmask: '255.0.0.0' } })
  const b = new UdpChannel({ port: 0, bindAddress: '127.0.0.2', broadcastTargets: [] })
  const env = makeEnvelope(MSG_TYPES.presence, 'loopback', { seq: 1, profileRev: 1 })
  const reply = vi.fn()
  try {
    await Promise.all([a.start(), b.start()])
    a.on('envelope', (_, __, from: RemoteInfo) => a.send(env, from.address, from.port))
    b.on('envelope', reply)
    b.send(env, '127.255.255.255', a.port)
    await expect.poll(() => reply.mock.calls.length).toBe(1)
    expect(reply.mock.calls[0][2]).toMatchObject({ address: '127.0.0.1', port: a.port })
  } finally {
    await Promise.all([a.stop(), b.stop()])
  }
})

it.runIf(process.platform === 'linux')('广播监听失败时释放相同端口的单播监听，随后可重新启动', async () => {
  const occupied = new UdpChannel({ port: 0, bindAddress: '127.255.255.255', broadcastTargets: [] })
  await occupied.start()
  const selected = new UdpChannel({
    port: occupied.port, adapter: { address: '127.0.0.1', netmask: '255.0.0.0' }
  })
  try {
    await expect(selected.start()).rejects.toMatchObject({ code: 'EADDRINUSE' })
    await occupied.stop()
    await selected.start()
  } finally {
    await Promise.all([occupied.stop(), selected.stop()])
  }
})

interface Bucket {
  tokens: number
  last: number
}

interface UdpInternals {
  buckets: Map<string, Bucket>
  onMessage(buf: Buffer, rinfo: RemoteInfo): void
}

function rinfo(address: string): RemoteInfo {
  return { address, family: 'IPv4', port: 17878, size: 0 }
}

it('指定网卡暂停时忽略迟到的广播和单播，恢复后仅在原网段收发', () => {
  const adapter = { address: '192.0.2.2', netmask: '255.255.255.0' }
  const udp = new UdpChannel({ adapter, port: 17878 })
  const incoming = vi.fn()
  const send = vi.spyOn(udp, 'send').mockImplementation(() => {})
  udp.on('envelope', incoming)
  const packet = makeEnvelope(MSG_TYPES.presence, 'neighbor', { seq: 1, profileRev: 1 })
  const input = () => (udp as unknown as UdpInternals).onMessage(encode(packet), rinfo('192.0.2.6'))
  udp.setAdapterAvailable(false)
  input()
  udp.broadcast(packet)
  expect(incoming).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  udp.setAdapterAvailable(true)
  input()
  udp.broadcast(packet)
  expect(incoming).toHaveBeenCalledOnce()
  expect(send.mock.calls).toEqual([[packet, '192.0.2.255', 17878]])
})

describe('UdpChannel 限速桶', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('消息到达时惰性清理十分钟前的桶', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const udp = new UdpChannel({ port: 0, bindAddress: '127.0.0.1', broadcastTargets: [] })
    const internals = udp as unknown as UdpInternals
    const now = Date.now()

    for (let i = 0; i < 2049; i += 1) {
      internals.buckets.set(`10.0.${Math.floor(i / 256)}.${i % 256}`, {
        tokens: 1,
        last: now - 11 * 60_000
      })
    }
    internals.buckets.set('127.0.0.1', { tokens: 60, last: now })

    internals.onMessage(
      encode(makeEnvelope(MSG_TYPES.presence, 'node-bob', { seq: 1, profileRev: 1 })),
      rinfo('127.0.0.1')
    )

    expect(internals.buckets.size).toBe(1)
    expect(internals.buckets.has('127.0.0.1')).toBe(true)
  })
})
