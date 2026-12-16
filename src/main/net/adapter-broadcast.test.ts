import { createSocket, type Socket } from 'node:dgram'
import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { listenAdapterBroadcast } from './adapter-broadcast'

vi.mock('node:dgram', () => ({ createSocket: vi.fn() }))

const adapter = { address: '192.0.2.5', netmask: '255.255.255.0' }
afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(createSocket).mockReset()
})

it.each(['linux', 'win32', 'darwin'])('%s 广播监听保留单播端口，只接收所选子网的其他主机', async platform => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: platform } }))
  const socket = Object.assign(new EventEmitter(), { bind: vi.fn((_: number, __: string, ready: () => void) => ready()) })
  vi.mocked(createSocket).mockReturnValue(socket as unknown as Socket)
  const receive = vi.fn()
  await listenAdapterBroadcast(17878, adapter, receive)
  expect(createSocket).toHaveBeenCalledWith({ type: 'udp4', reuseAddr: platform !== 'linux' })
  expect(socket.bind).toHaveBeenCalledWith(17878, platform === 'linux' ? '192.0.2.255' : '0.0.0.0', expect.any(Function))
  const data = Buffer.from('test')
  for (const address of ['192.0.2.0', '192.0.2.5', '192.0.2.255', '192.0.3.6', '192.0.2.6']) {
    socket.emit('message', data, { address })
  }
  expect(receive.mock.calls).toEqual([[data, { address: '192.0.2.6' }]])
})

it('点对点网卡无广播目标时不额外打开通配地址监听', async () => {
  expect(await listenAdapterBroadcast(17878, { ...adapter, netmask: '255.255.255.254' }, vi.fn())).toBeUndefined()
  expect(createSocket).not.toHaveBeenCalled()
})
