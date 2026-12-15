import { randomInt } from 'node:crypto'
import { createSocket, type Socket } from 'node:dgram'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setImmediate } from 'node:timers/promises'

// Node can signal close on nextTick. Cross a complete libuv close phase before rebinding.
export async function afterLoopbackClose(): Promise<void> {
  await setImmediate()
  await setImmediate()
}

/** The session needs the same port for local TCP and UDP and for the remote UDP peer. */
export async function bindLoopbackPeer(): Promise<Socket> {
  for (let attempt = 1; ; attempt++) {
    // Keep the shared TCP/UDP port below the runners' ephemeral ranges. Other tests bind
    // port 0 between releasing the probes and starting the session on 127.0.0.1.
    const port = randomInt(10_000, 32_768)
    const tcp = createServer()
    const local = createSocket('udp4')
    const peer = createSocket('udp4')
    try {
      // Claim the peer first. A competing fixture must not briefly occupy the session's port.
      peer.bind(port, '127.0.0.2')
      await once(peer, 'listening')
      tcp.listen(port, '127.0.0.1')
      await once(tcp, 'listening')
      local.bind(port, '127.0.0.1')
      await once(local, 'listening')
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
      await afterLoopbackClose()
    }
  }
}
