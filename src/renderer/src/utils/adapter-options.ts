import type { SettingsView } from '../../../shared/ipc'
import { tr } from './i18n'

type AdapterSettings = Pick<SettingsView, 'preferredAdapter' | 'preferredLocalIp' | 'networkInterfaces'>

/** Linux / Windows 的网卡序号常在末尾；让浏览器根据实际字宽省略中间，保留完整标签用于悬停和复制。 */
export function adapterLabelParts(label: string): [string, string] {
  const separator = label.indexOf(' · ')
  if (separator < 0) return [label, '']
  const name = label.slice(separator + 3)
  const chars = Array.from(name)
  if (chars.length <= 6) return [label, '']
  const end = name.match(/(?:\s#?|#)\d{1,6}$/u)?.[0] ?? chars.slice(-6).join('')
  return [label.slice(0, label.length - end.length), end]
}

/** IP 放在前面，窄窗口下也能辨认同一网卡上的多个地址。 */
export function adapterOptions(settings: AdapterSettings) {
  const { preferredAdapter, preferredLocalIp } = settings
  const options = (settings.networkInterfaces ?? []).map(({ name, address }) => ({
    value: address + '/' + name,
    label: address + ' · ' + name,
    preferredAdapter: name,
    preferredLocalIp: address,
    disabled: false
  }))
  const automatic = {
    value: '', label: tr('自动选择'), preferredAdapter: '', preferredLocalIp: '', disabled: false
  }
  if (!preferredAdapter) return { options: [automatic, ...options], selected: automatic }
  // DHCP 换址时，和主进程一样只在原网卡上回退。原网卡不在时保留原选择，不能显示成自动。
  const matching = options.filter(item => item.preferredAdapter === preferredAdapter)
  const selected = matching.find(item => item.preferredLocalIp === preferredLocalIp) ?? matching[0]
  if (selected) return { options: [automatic, ...options], selected }
  const missing = {
    value: preferredLocalIp + '/' + preferredAdapter,
    label: tr('不可用') + ' · ' + preferredAdapter,
    preferredAdapter, preferredLocalIp, disabled: true
  }
  return { options: [automatic, missing, ...options], selected: missing }
}
