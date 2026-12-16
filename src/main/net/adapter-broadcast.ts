import { createSocket, type RemoteInfo, type Socket } from 'node:dgram'
import { lanSubnets, onLan, type LanInterface } from './compat/lan'

/**
 * UDP 主套接字绑定指定单播地址以固定出站源 IP，但 Linux 不会向它投递广播。
 * 另开只收不发的同端口监听。Linux 可直接绑定子网广播地址，其他平台用源网段过滤。
 */
export async function listenAdapterBroadcast(
  port: number,
  adapter: LanInterface,
  onMessage: (data: Buffer, rinfo: RemoteInfo) => void
): Promise<Socket | undefined> {
  const subnets = lanSubnets([adapter])
  const broadcast = subnets[0]?.broadcast
  if (!broadcast) return undefined
  const linux = process.platform === 'linux'
  const socket = createSocket({ type: 'udp4', reuseAddr: !linux })
  socket.on('message', (data, rinfo) => {
    if (onLan(rinfo.address, subnets)) onMessage(data, rinfo)
  })
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject)
      socket.bind(port, linux ? broadcast : '0.0.0.0', () => {
        socket.removeListener('error', reject)
        socket.on('error', () => { /* 临时收包错误不影响单播通道。 */ })
        resolve()
      })
    })
    return socket
  } catch (err) {
    socket.close()
    throw err
  }
}
