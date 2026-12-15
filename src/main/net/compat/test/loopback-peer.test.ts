import { Socket } from 'node:dgram'
import { expect, it, vi } from 'vitest'
import { bindLoopbackPeer } from './loopback-peer'

it('selects another loopback port when Windows excludes a UDP candidate', async () => {
  const bind = vi.spyOn(Socket.prototype, 'bind').mockImplementationOnce(function (this: Socket) {
    const error = Object.assign(new Error('UDP port excluded'), { code: 'EACCES' })
    process.nextTick(() => this.emit('error', error))
    return this
  })
  try {
    const peer = await bindLoopbackPeer()
    try {
      expect(peer.address().address).toBe('127.0.0.2')
      expect(peer.address().port).toBeLessThan(32_768)
    } finally {
      await new Promise<void>(resolve => peer.close(resolve))
    }
  } finally {
    bind.mockRestore()
  }
})
