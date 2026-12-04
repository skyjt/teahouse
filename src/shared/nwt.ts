/** IPC views for the opt-in, IP Messenger compatible session. */
export interface NwtPeer {
  ip: string
  name: string
  group: string
  online: boolean
  seen: number
}

export interface NwtMessage {
  id: string
  ip: string
  text: string
  at: number
  file?: { name: string; size: number; state: 'offered' | 'saving' | 'saved' | 'failed' | 'waiting' | 'served' | 'expired' }
  state: 'received' | 'pending' | 'acknowledged' | 'unconfirmed' | 'failed'
}

export interface NwtView {
  targets: string[]
  running: boolean
  error: '' | 'port-busy' | 'network'
  peers: NwtPeer[]
  messages: NwtMessage[]
}

export type NwtResult = 'ok' | 'invalid-target' | 'too-many' | 'disabled' | 'invalid-text' | 'encoding' | 'network' | 'file-port-busy' | 'file-unavailable' | 'offer-limit'
