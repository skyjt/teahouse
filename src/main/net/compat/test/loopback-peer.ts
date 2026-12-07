import { randomInt } from 'node:crypto'
import { createSocket, type Socket } from 'node:dgram'
import { once } from 'node:events'
import { createServer } from 'node:net'

/** The session needs the same port for local TCP and UDP and for the remote UDP peer. */
export async function bindLoopbackPeer(): Promise<Socket> {
  for (let attempt = 1; ; attempt++) {
    // Windows can exclude a whole range for UDP while handing those ports out sequentially for TCP.
    const port = randomInt(10_000, 65_536)
    const tcp = createServer()
    const local = createSocket('udp4')
    const peer = createSocket('udp4')
    try {
      tcp.listen(port, '127.0.0.1')
      await once(tcp, 'listening')
      local.bind(port, '127.0.0.1')
      await once(local, 'listening')
      peer.bind(port, '127.0.0.2')
      await once(peer, 'listening')
      return peer
    } catch (error) {
      peer.close()
      const code = (error as NodeJS.ErrnoException).code
      if ((code !== 'EADDRINUSE' && code !== 'EACCES') || attempt >= 32) throw error
    } finally {
      await Promise.all([
        new Promise<void>(resolve => tcp.close(() => resolve())),
        new Promise<void>(resolve => local.close(resolve))
      ])
    }
  }
}
