/** IPC views for the IP Messenger compatible session. */
export interface NwtPeer {
  ip: string
  client: 'nwt' | 'ipmsg'
  name: string
  group: string
  online: boolean
  seen: number
  /** Native discovery is fresh but the IP Messenger chat channel has not answered. */
  nativeOnly?: true
}

export type NwtNotice = 'image' | 'face' | 'nudge' | 'folder' | 'attachment' | 'protected'
  | 'group-invite' | 'remote-help' | 'shared-files' | 'private-mode' | 'screenshot'

export const nwtNoticeText: Record<NwtNotice, string> = {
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
  notice?: NwtNotice
  file?: { name: string; size: number; state: 'offered' | 'saving' | 'saved' | 'failed' | 'waiting' | 'served' | 'expired' | 'declining' | 'declined' | 'cancelled' }
  state: 'received' | 'pending' | 'acknowledged' | 'unconfirmed' | 'failed'
}

export interface NwtView {
  targets: string[]
  running: boolean
  error: '' | 'port-busy' | 'network'
  nativeDiscoveryError?: 'port-busy' | 'network'
  peers: NwtPeer[]
  messages: NwtMessage[]
}

export type NwtResult = 'ok' | 'invalid-target' | 'too-many' | 'disabled' | 'native-only' | 'invalid-text' | 'encoding' | 'network' | 'file-port-busy' | 'file-unavailable' | 'offer-limit'

/** Capabilities of the classic client’s IP Messenger transport, independently of its native protocol. */
export const nwtCapabilities = {
  text: true, file: true, imageAttachment: true, inlineImage: false, sendNudge: false, receiveNudge: true, group: false
} as const
