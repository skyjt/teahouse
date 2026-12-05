export type NwtMode = 'native' | 'ipmsg'
export interface NwtPeer {
  ip: string
  client: 'nwt' | 'ipmsg' | 'unknown'
  name: string
  group: string
  online: boolean
  seen: number
  /** Native discovery is fresh but the IP Messenger chat channel has not answered. */
  nativeOnly?: true
  uid?: string
  supportsFile?: boolean
  supportsNudge?: boolean
  supportsGroup?: boolean
}

export interface NwtGroup {
  kind: 'group'
  id: string
  name: string
  owner: string
  members: { id: string; name: string }[]
  state: 'invited' | 'waiting' | 'joined' | 'left'
  /** Present on groups created by this client. Pending contacts are not members yet. */
  pendingInvitations?: number
  offlineMembers?: number
  online: boolean
  seen: number
}

export type NwtContact = NwtPeer | NwtGroup
export function isNwtGroup(contact: NwtContact): contact is NwtGroup { return 'kind' in contact }
export function nwtKey(contact: NwtContact): string {
  if (isNwtGroup(contact)) return 'group:' + contact.id
  return contact.uid ? 'nwt:' + contact.uid : contact.ip
}
export function nwtMessageKey(message: NwtMessage): string { return message.conversation ?? message.ip }

export type NwtContentPart =
  | { kind: 'text'; text: string }
  | { kind: 'image'; key: string; state: 'loading' | 'ready' | 'failed' }
  | { kind: 'unavailable'; image?: boolean }

export interface NwtInlineImage {
  mime: string
  bytes: ArrayBuffer
}

export type NwtNotice = 'image' | 'face' | 'nudge' | 'folder' | 'attachment' | 'protected'
  | 'outgoing-nudge' | 'native-media' | 'native-image-unavailable' | 'group-invite' | 'remote-help' | 'shared-files' | 'private-mode' | 'screenshot'

export const nwtNoticeText: Record<NwtNotice, string> = {
  'outgoing-nudge': '已发送窗口震动',
  'native-media': '对方发送了暂不支持的富媒体消息',
  'native-image-unavailable': '这张图片未能显示',
  image: '对方尝试发送内联图片', face: '对方尝试发送图形表情', nudge: '对方发来一次窗口震动',
  folder: '对方尝试发送文件夹', attachment: '已拒收不支持的附件', protected: '无法读取加密或加锁的消息',
  'group-invite': '对方尝试邀请你加入内网通群', 'remote-help': '对方尝试发起远程协助',
  'shared-files': '对方尝试查看共享文件', 'private-mode': '对方尝试开启密聊', screenshot: '对方尝试发送截图'
}

export interface NwtMessage {
  id: string
  ip: string
  text: string
  at: number
  conversation?: string
  sender?: string
  wireNumber?: string
  /** Pieces of one incoming message, in the order chosen by its sender. */
  parts?: NwtContentPart[]
  notice?: NwtNotice
  file?: { name: string; size: number; state: 'offered' | 'saving' | 'saved' | 'failed' | 'waiting' | 'served' | 'expired' | 'declining' | 'declined' | 'cancelled' }
  state: 'received' | 'sent' | 'partial' | 'pending' | 'acknowledged' | 'unconfirmed' | 'failed'
}

export interface NwtView {
  mode?: NwtMode
  nativeAvailable?: boolean
  groups?: NwtGroup[]
  groupStorageError?: boolean
  targets: string[]
  running: boolean
  error: '' | 'port-busy' | 'network'
  nativeDiscoveryError?: 'port-busy' | 'network'
  peers: NwtPeer[]
  messages: NwtMessage[]
}

export type NwtResult = 'ok' | 'invalid-target' | 'too-many' | 'disabled' | 'native-only' | 'invalid-text' | 'encoding' | 'network' | 'file-port-busy' | 'image-unavailable' | 'file-unavailable' | 'offer-limit' | 'members-offline' | 'partial-group' | 'group-unavailable' | 'group-limit' | 'rate-limited'

/** Capabilities of the classic client’s IP Messenger transport, independently of its native protocol. */
export const nwtCapabilities = {
  text: true, file: true, imageAttachment: true, inlineImage: false, sendNudge: false, receiveNudge: true, group: false
} as const
