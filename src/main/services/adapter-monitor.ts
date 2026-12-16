import type { UdpChannel } from '../net/udp'
import { type AppState, updateProfileMac } from '../store/app-state'
import { adapterStatus, type AdapterBinding } from '../util/local-network'

/** 地址变更时写盘异常不能中断发现心跳，也不能继续发布旧地址。 */
export function refreshSharedMac(state: AppState, mac: string): boolean {
  const previous = state.profile.mac
  try {
    return updateProfileMac(state, mac)
  } catch (error) {
    console.warn('[net] 未能保存资料版本，暂停公开网卡地址', (error as NodeJS.ErrnoException).code)
    return previous !== state.profile.mac
  }
}

/** 从不重绑。只有启动时绑定的同名、同 IP 和同子网恢复后，才恢复原有网络通道。 */
export function checkAdapter(state: AppState, binding: AdapterBinding, udp: UdpChannel) {
  if (!binding.preferredAdapter && !state.config.shareMac && !state.profile.mac) return
  const { localMac, adapterUnavailable } = adapterStatus(binding)
  const availabilityChanged = adapterUnavailable !== (udp.localAddress === '')
  if (availabilityChanged) udp.setAdapterAvailable(!adapterUnavailable)
  const macChanged = refreshSharedMac(state, localMac)
  if (availabilityChanged || macChanged) return { available: !adapterUnavailable, availabilityChanged, macChanged }
}
