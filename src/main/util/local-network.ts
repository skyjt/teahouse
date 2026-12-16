import { networkInterfaces } from 'node:os'
import { isIPv4 } from 'node:net'
import type { NetworkInterfaceView } from '../../shared/ipc'
import { isMacAddress } from '../../shared/protocol'

export interface LocalAdapter extends NetworkInterfaceView {
  netmask: string
}

interface AdapterPreference {
  preferredAdapter: string
  preferredLocalIp: string
}

/** 运行期只使用启动时解析的绑定地址，设置中的待重启选项不能改变现有套接字的身份。 */
export interface AdapterBinding extends AdapterPreference {
  adapter?: LocalAdapter
}

export function listLocalAdapters(): LocalAdapter[] {
  const adapters: LocalAdapter[] = []
  let interfaces: ReturnType<typeof networkInterfaces>
  try {
    interfaces = networkInterfaces()
  } catch {
    return adapters
  }
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== 'IPv4' || !isIPv4(entry.address) || !isIPv4(entry.netmask) ||
          entry.address === '0.0.0.0' || entry.address === '255.255.255.255') continue
      const mac = (entry.mac ?? '').toLowerCase().replace(/-/g, ':')
      adapters.push({ name, address: entry.address, netmask: entry.netmask, mac: isMacAddress(mac) ? mac : '' })
    }
  }
  return adapters
}

export function selectAdapter(
  { preferredAdapter, preferredLocalIp }: AdapterPreference,
  adapters = listLocalAdapters()
): AdapterBinding {
  // DHCP 续租后只在同一块网卡内找新地址，绝不按旧 IP 匹配另一块网卡。
  const candidates = adapters.filter(item => item.name === preferredAdapter)
  const adapter = candidates.find(item => item.address === preferredLocalIp) ?? candidates[0]
  return { preferredAdapter, preferredLocalIp, adapter }
}

/** 自动模式沿用原有的首个外部 IPv4 展示规则，收发不受限。 */
export function adapterStatus(binding: AdapterBinding, adapters = listLocalAdapters()) {
  const active = binding.preferredAdapter
    ? adapters.find(a => a.name === binding.preferredAdapter && a.address === binding.adapter?.address &&
      a.netmask === binding.adapter.netmask)
    : adapters[0]
  return {
    activeAdapter: active?.name ?? '',
    adapterUnavailable: !!binding.preferredAdapter && !active,
    localIp: active?.address ?? (binding.preferredAdapter ? '' : '127.0.0.1'),
    localMac: active?.mac ?? ''
  }
}

export function adapterSettings(binding: AdapterBinding, config: AdapterPreference, adapters = listLocalAdapters()) {
  return {
    ...adapterStatus(binding, adapters),
    preferredAdapter: config.preferredAdapter,
    preferredLocalIp: config.preferredLocalIp,
    adapterRestartRequired: binding.preferredAdapter !== config.preferredAdapter ||
      binding.preferredLocalIp !== config.preferredLocalIp,
    networkInterfaces: adapters.map(({ name, address, mac }) => ({ name, address, mac }))
  }
}

export function validAdapterSelection(name: unknown, ip: unknown, adapters = listLocalAdapters()): boolean {
  return (name === '' && ip === '') || adapters.some(a => a.name === name && a.address === ip)
}
