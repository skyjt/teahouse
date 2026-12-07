import { createSocket, type Socket } from 'node:dgram'
import { once } from 'node:events'
import { createServer, type AddressInfo, type Server } from 'node:net'

/** The session needs the same port for local TCP and UDP and for the remote UDP peer. */
export async function bindLoopbackPeer(): Promise<Socket> {
  const candidates: Server[] = []
  try {
    while (true) {
      const tcp = createServer()
      candidates.push(tcp)
      tcp.listen(0, '127.0.0.1')
      await once(tcp, 'listening')
      const { port } = tcp.address() as AddressInfo
      const local = createSocket('udp4')
      const peer = createSocket('udp4')
      try {
        local.bind(port, '127.0.0.1')
        await once(local, 'listening')
        peer.bind(port, '127.0.0.2')
        await once(peer, 'listening')
        return peer
      } catch (error) {
        peer.close()
        if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || candidates.length >= 16) throw error
        // Keep rejected TCP ports reserved until the kernel selects a different one.
      } finally {
        await new Promise<void>(resolve => local.close(resolve))
      }
    }
  } finally {
    await Promise.all(candidates.map(server => new Promise<void>(resolve => server.close(() => resolve()))))
  }
}
