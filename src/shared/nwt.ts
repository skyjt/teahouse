import { SYSTEM_MESSAGE_TEMPLATES } from './i18n'

export const NWT_MAX_INLINE_IMAGE_BYTES = 32 * 1024 * 1024
export const NWT_MAX_DIRECT_FILE_BYTES = 2 * 1024 ** 3

export type NwtMode = 'native' | 'ipmsg'
export type NwtChatSetting = 'pinned' | 'muted' | 'hidden'
export interface NwtPeer {
  ip: string
  client: 'nwt' | 'ipmsg' | 'unknown'
  name: string
  group: string
  online: boolean
  seen: number
  /** Native discovery is fresh but the IP Messenger chat channel has not answered. */
  nativeOnly?: true
  profilePending?: boolean
  /** Restored from disk, waiting for this process to check the contact. */
  presencePending?: boolean
  /** A live native session can fetch a previously uncached photo. */
  chatConnected?: boolean
  uid?: string
  /** MD5 advertised by Classic for this peer's custom photo. */
  avatarDigest?: string
  supportsFile?: boolean
  /** Only valid for the currently connected Classic session. */
  supportsDirectFile?: boolean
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
/** The full native handshake records capabilities even when the peer supports no file transfer. */
export function isKnownNwtPeer(p: NwtContact | undefined): p is NwtPeer & { uid: string } {
  return !!p && !isNwtGroup(p) && p.client === 'nwt' && !!p.uid && !!p.ip && typeof p.supportsFile === 'boolean'
}
const photoId = /^[a-f0-9]{32}$/
export function nwtAvatarUrl(contact: NwtContact): string {
  if (isNwtGroup(contact) || contact.client !== 'nwt' || !contact.uid || !contact.avatarDigest ||
    !photoId.test(contact.uid) || !photoId.test(contact.avatarDigest)) return ''
  return `pantry-nwt-avatar://peer/${contact.uid}/${contact.avatarDigest}`
}
export function parseNwtAvatarUrl(url: string): { uid: string; digest: string } | null {
  const match = /^pantry-nwt-avatar:\/\/peer\/([a-f0-9]{32})\/([a-f0-9]{32})$/.exec(url)
  return match ? { uid: match[1], digest: match[2] } : null
}
export function nwtKey(contact: NwtContact): string {
  if (isNwtGroup(contact)) return 'group:' + contact.id
  return contact.uid ? 'nwt:' + contact.uid : contact.ip
}
// 普通群与内网通群都使用 group: 前缀，兼容模式切换后同一 IP 也可能指向不同联系人。
export function nwtCaptureId(mode: NwtMode | undefined, key: string): string {
  return 'compat:' + (mode ?? 'ipmsg') + ':' + key
}
export function nwtMessageKey(message: NwtMessage): string { return message.conversation ?? message.ip }

export const nwtImageFailureText = {
  connect: '无法连接对方的图片端口',
  refused: '对方的图片端口拒绝了连接',
  unreachable: '当前网络无法到达对方的图片端口',
  timeout: '接收图片超时',
  transfer: '图片传输中断',
  permission: '系统拒绝了图片的局域网连接',
  protocol: '对方返回的图片传输数据无法识别',
  checksum: '图片内容与发送方的校验值不符',
  size: '图片为空或超过 32 MiB',
  format: '无法解码这张图片',
  dimensions: '图片尺寸超过预览上限',
  source: '图片来源已离线或已过期',
  port: '对方未提供可用的图片端口',
  busy: '等待接收的图片过多，请稍后重发',
  expired: '图片已从预览缓存移除'
} as const
export type NwtImageFailure = keyof typeof nwtImageFailureText

/** 原生链接在本段原文中的起止位置，按 Unicode 码点计数，结束位置不包含在内。 */
export type NwtLinkRange = [number, number]

export function validNwtLinkRanges(text: string, ranges: unknown): ranges is NwtLinkRange[] {
  if (!Array.isArray(ranges) || !ranges.length || ranges.length > 256) return false
  const length = Array.from(text).length
  let end = 0
  for (const range of ranges) {
    if (!Array.isArray(range) || range.length !== 2) return false
    const [from, to] = range
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < end || to <= from || to > length) return false
    end = to
  }
  return true
}

export type NwtContentPart =
  | { kind: 'text'; text: string; linkRanges?: NwtLinkRange[] }
  | { kind: 'image'; key: string; viewerId?: string; state: 'loading' | 'ready' | 'failed'; reason?: NwtImageFailure; port?: number }
  | { kind: 'unavailable'; image?: boolean }

export function canRetryNwtImage(part: NwtContentPart): boolean {
  return part.kind === 'image' && part.state === 'failed' &&
    ['connect', 'refused', 'unreachable', 'timeout', 'transfer', 'permission', 'busy'].includes(part.reason ?? '')
}

export function isNwtViewerId(value: unknown): value is string {
  return typeof value === 'string' && /^nwt-img-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
}

export interface NwtInlineImage {
  mime: string
  bytes: ArrayBuffer
}

export type NwtNotice = 'image' | 'face' | 'nudge' | 'folder' | 'attachment' | 'protected'
  | 'outgoing-nudge' | 'native-media' | 'native-image-unavailable' | 'native-recall-request'
  | 'group-invite' | 'remote-help' | 'shared-files' | 'private-mode' | 'screenshot'

export const nwtNoticeText: Record<NwtNotice, string> = {
  'outgoing-nudge': SYSTEM_MESSAGE_TEMPLATES['nudge.sent'],
  'native-media': '对方发送了暂不支持的富媒体消息',
  'native-recall-request': '对方请求撤回一条消息，原消息仍保留',
  'native-image-unavailable': '这张图片未能显示',
  image: '对方尝试发送内联图片', face: '对方尝试发送图形表情', nudge: SYSTEM_MESSAGE_TEMPLATES['nudge.received'],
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
  senderUid?: string
  wireNumber?: string
  /** Pieces of one incoming message, in the order chosen by its sender. */
  parts?: NwtContentPart[]
  notice?: NwtNotice
  file?: {
    name: string
    size: number
    state: 'offered' | 'saving' | 'saved' | 'failed' | 'waiting' | 'served' | 'expired' | 'declining' | 'declined' | 'cancelled'
    /** Live transfer only. A request is not confirmation that the peer saved the file. */
    directRequested?: boolean
    transferred?: number
  }
  state: 'received' | 'sent' | 'partial' | 'pending' | 'acknowledged' | 'unconfirmed' | 'failed'
}

export function canRequestNwtDirectFile(peer: NwtContact | undefined, message: NwtMessage): boolean {
  const file = message.file
  return isKnownNwtPeer(peer) && peer.online && peer.chatConnected === true &&
    peer.supportsFile === true && peer.supportsDirectFile === true &&
    message.conversation === nwtKey(peer) && message.ip === peer.ip && message.state === 'sent' &&
    file?.state === 'waiting' && !file.directRequested && file.transferred === undefined &&
    Number.isSafeInteger(file.size) && file.size >= 0 && file.size <= NWT_MAX_DIRECT_FILE_BYTES
}

export type NwtEnableIssue = 'client-running' | 'udp-9011-busy' | 'udp-9012-busy' | 'udp-2425-busy' | 'tcp-2425-busy' | 'native-ports-busy' | 'check-unavailable' | 'compat-start-failed' | 'compat-save-failed'
export interface NwtControlState { running: boolean; mode: NwtMode; issue: NwtEnableIssue | null; nativeAvailable?: boolean }

export interface NwtHistoryEntry {
  revision: number
  /** Last update, removal or history invalidation on the same revision clock. Defaults to 0. */
  editRevision?: number
  contact: NwtContact
  opened: number
  unread: number
  pinned?: boolean
  muted?: boolean
  hidden?: boolean
  last?: NwtMessage
  lastReceivedId?: string
}
export interface NwtHistoryPage { messages: NwtMessage[]; before: number | null }

export interface NwtView {
  history?: NwtHistoryEntry[]
  historyRevision?: number
  peersRevision?: number
  peersDelta?: boolean
  starting?: boolean
  historyStorageError?: boolean
  selfUid?: string
  mode?: NwtMode
  nativeAvailable?: boolean
  groups?: NwtGroup[]
  groupStorageError?: boolean
  targets: string[]
  running: boolean
  error: '' | 'port-busy' | 'network'
  nativeDiscoveryError?: 'port-busy' | 'network'
  startupIssue?: NwtEnableIssue
  peers: NwtPeer[]
  messages: NwtMessage[]
}

export interface NwtClipboardFile {
  path: string
  name: string
  size: number
  directory: boolean
  /** Local composer preview only. Sending still uses the original file selection. */
  previewBytes?: ArrayBuffer
}

export type NwtResult = NwtEnableIssue | 'ok' | 'invalid-target' | 'too-many' | 'disabled' | 'native-only' | 'invalid-text' | 'encoding' | 'network' | 'file-port-busy' | 'image-unavailable' | 'file-unavailable' | 'direct-unavailable' | 'directory-unsupported' | 'offer-limit' | 'members-offline' | 'peer-unreachable' | 'partial-group' | 'group-unavailable' | 'group-limit' | 'rate-limited'

/** Capabilities of the classic client’s IP Messenger transport, independently of its native protocol. */
export const nwtCapabilities = {
  text: true, file: true, imageAttachment: true, inlineImage: false, sendNudge: false, receiveNudge: true, group: false
} as const
