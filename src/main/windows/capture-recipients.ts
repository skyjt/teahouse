import { tr } from '../../i18n'
import type { CaptureInit } from '../../shared/ipc'
import { isNwtGroup, nwtCaptureId, nwtKey, type NwtMode, type NwtResult, type NwtView } from '../../shared/nwt'

interface CompatSession {
  isRunning(): boolean
  snapshot(): NwtView
  canSendImage(target: string): boolean
  offerImageBytes(target: string, bytes: ArrayBuffer): Promise<NwtResult>
}

/** 快捷键只列在线收件人；从会话进入时，允许已知的内网通联系人按原有逻辑重连。 */
export function compatCaptureRecipients(
  session: CompatSession, mode: NwtMode, pinnedConvId: string | null
): CaptureInit['recipients'] {
  if (!session.isRunning() || (pinnedConvId && !pinnedConvId.startsWith(nwtCaptureId(mode, '')))) return []
  const { peers, groups } = session.snapshot()
  const recipients: CaptureInit['recipients'] = []
  for (const contact of [...peers, ...(groups ?? [])]) {
    const key = nwtKey(contact)
    const convId = nwtCaptureId(mode, key)
    if (pinnedConvId ? convId !== pinnedConvId : !contact.online) continue
    if (!session.canSendImage(key)) continue
    const name = contact.name || (isNwtGroup(contact) ? tr('内网通群') : contact.ip)
    if (pinnedConvId) return [{ convId, name }]
    const label = mode === 'ipmsg' ? tr('飞鸽/飞秋互通') : isNwtGroup(contact) ? tr('内网通群') : tr('内网通')
    const ip = !isNwtGroup(contact) && name !== contact.ip ? ' · ' + contact.ip : ''
    recipients.push({ convId, name: name + ' · ' + label + ip })
  }
  return recipients
}

/** 只接受截图时列出的目标。确认期间可能已切换协议、退群或失去发图能力。 */
export async function sendCompatCapture(
  session: CompatSession, mode: NwtMode, convId: string, bytes: ArrayBuffer
): Promise<boolean> {
  const prefix = nwtCaptureId(mode, '')
  if (!convId.startsWith(prefix)) return false
  const key = convId.slice(prefix.length)
  if (!session.canSendImage(key)) return false
  const result = await session.offerImageBytes(key, bytes)
  // 原生群聊已在消息上标记部分送达，避免把已发出的截图当成失败再发一遍。
  return result === 'ok' || result === 'partial-group'
}
