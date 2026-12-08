import { computed, ref, shallowRef } from 'vue'
import type { PendingAttachment } from '../utils/pending-attachments'
import { defineStore } from 'pinia'
import { nwtKey, nwtMessageKey, isNwtGroup, type NwtChatSetting, type NwtContact, type NwtPeer, type NwtMessage, type NwtView } from '../../../shared/nwt'

/** One subscription supplies contact discovery, recent chats, search and the open conversation. */
export const useNwtStore = defineStore('nwt', () => {
  const view = shallowRef<NwtView>({ targets: [], running: false, error: '', peers: [], messages: [] })
  const activeKey = ref('')
  const directoryExpanded = ref(false)
  const opened = ref<Record<string, number>>({})
  const rosterPeers = ref<Record<string, NwtPeer>>({})
  const drafts = new Map<string, { text: string; attachments: Pick<PendingAttachment, 'file' | 'name' | 'path' | 'size'>[] }>()
  const lastRead = ref<Record<string, string>>({})
  const nameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const contacts = computed(() => {
    const saved = new Map((view.value.history ?? []).map(e => [nwtKey(e.contact), e.contact]))
    for (const peer of view.value.peers) {
      const key = nwtKey(peer), old = saved.get(key)
      saved.set(key, peer.profilePending && old && !isNwtGroup(old) ? { ...old, ip: peer.ip, profilePending: true } : peer)
    }
    for (const group of view.value.groups ?? []) saved.set(nwtKey(group), group)
    const contacts: NwtContact[] = [...saved.values()].filter(p => !isNwtGroup(p) || p.state !== 'left')
    const known = new Set(contacts.flatMap(p => isNwtGroup(p) ? [] : [p.ip]))
    for (const ip of view.value.targets) {
      if (!known.has(ip)) contacts.push({ ip, name: ip, client: view.value.mode === 'native' ? 'unknown' : 'ipmsg', group: '', online: false, seen: 0 })
    }
    return contacts.sort((a, b) => Number(b.online) - Number(a.online) || nameOrder.compare(a.name, b.name))
  })
  const byKey = computed(() => {
    const result = new Map(contacts.value.map(p => [nwtKey(p), p]))
    for (const e of view.value.history ?? []) {
      if (isNwtGroup(e.contact) && e.contact.state === 'left' && (e.opened || e.last) && !result.has(nwtKey(e.contact))) result.set(nwtKey(e.contact), e.contact)
    }
    if (view.value.mode === 'native') {
      for (const [key, peer] of Object.entries(rosterPeers.value)) {
        if (!result.has(key)) result.set(key, peer)
      }
    }
    return result
  })
  const directoryPeers = computed(() => contacts.value.filter((p): p is NwtPeer => !isNwtGroup(p)))
  const directoryGroups = computed(() => contacts.value.filter(isNwtGroup))
  const onlinePeers = computed(() => directoryPeers.value.filter(p => p.online).length)
  const recent = computed(() => {
    const last = new Map<string, NwtMessage>()
    const unread = new Map<string, number>()
    for (const m of view.value.messages) {
      const key = nwtMessageKey(m)
      last.set(key, m)
      if (m.state === 'received') unread.set(key, m.id === lastRead.value[key] ? 0 : (unread.get(key) ?? 0) + 1)
    }
    const archives = new Map((view.value.history ?? []).map(e => [nwtKey(e.contact), e]))
    return [...byKey.value.values()].flatMap(peer => {
      const key = nwtKey(peer)
      const entry = archives.get(key)
      if (entry?.hidden) return []
      const latest = entry?.last ?? last.get(key)
      const openedAt = opened.value[key] || entry?.opened
      if (!openedAt && !latest && !isNwtGroup(peer)) return []
      return [{ type: 'compat' as const, id: 'compat:' + key, peer, pinned: !!entry?.pinned, muted: !!entry?.muted,
        lastTs: latest?.at ?? openedAt ?? peer.seen, last: latest, unread: entry && !view.value.historyStorageError ? (entry.lastReceivedId === lastRead.value[key] ? 0 : entry.unread) : unread.get(key) ?? 0 }]
    })
  })
  const totalUnread = computed(() => recent.value.reduce((n, conversation) => n + conversation.unread, 0))
  let generation = 0
  let unsubscribe: (() => void) | undefined
  let refreshOnShow = false
  async function reload(): Promise<void> {
    const run = ++generation
    const previous = view.value
    const next = await window.pantry.getNwt({ mode: previous.mode, historyRevision: previous.historyRevision, peersRevision: previous.peersRevision })
    if (run !== generation) return
    if (next.mode === previous.mode) {
      if (next.history === undefined && next.historyRevision !== undefined && next.historyRevision === previous.historyRevision) next.history = previous.history
      if (next.peersDelta) {
        if (next.peers.length) {
          const peers = new Map(previous.peers.map(p => [p.uid, p]))
          for (const p of next.peers) peers.set(p.uid, p)
          next.peers = [...peers.values()]
        } else next.peers = previous.peers
      }
    }
    view.value = next
    if (activeKey.value && !byKey.value.has(activeKey.value)) activeKey.value = ''
  }
  async function setChatSetting(key: string, setting: NwtChatSetting, enabled: boolean): Promise<boolean> {
    const mode = view.value.mode
    if (!mode || !await window.pantry.setNwtChatSetting(mode, key, setting, enabled)) return false
    if (mode === view.value.mode) {
      if (setting === 'hidden' && enabled && activeKey.value === key) activeKey.value = ''
      await reload()
    }
    return true
  }
  function openCreatedGroup(id: string): void {
    const key = 'group:' + id
    opened.value[key] = Date.now()
    activeKey.value = key
    // The native create reply follows the group event. Supersede any pre-invite snapshot.
    void reload()
  }
  function onVisibilityChange(): void {
    if (document.hidden || !refreshOnShow) return
    refreshOnShow = false
    void reload()
  }
  function start(): void {
    if (unsubscribe) return
    document.addEventListener('visibilitychange', onVisibilityChange)
    unsubscribe = window.pantry.onNwtChanged(() => {
      // The main process keeps receiving and saving messages while the window is minimized.
      if (document.hidden) refreshOnShow = true
      else { refreshOnShow = false; void reload() }
    })
    void reload()
  }
  function stop(): void {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    refreshOnShow = false
    generation++
    unsubscribe?.()
    unsubscribe = undefined
  }
  function open(ip: string, fromGroup?: string, messageId?: string): void {
    if (!byKey.value.has(ip)) return
    if (view.value.history && view.value.mode) void window.pantry.openNwtChat(view.value.mode, ip, fromGroup, messageId)
    opened.value[ip] ??= Date.now()
    activeKey.value = ip
  }
  function openMember(uid: string, source?: { id: string; name: string }): void {
    const group = byKey.value.get(activeKey.value)
    if (!group || !isNwtGroup(group) || !uid || uid === view.value.selfUid) return
    const key = 'nwt:' + uid
    const peer = byKey.value.get(key)
    const member = group.members.find(m => m.id === uid)
    const senderName = member ? undefined : source?.name || view.value.messages.find(m =>
      m.conversation === activeKey.value && m.senderUid === uid && m.state === 'received')?.sender
    if (!member && !senderName) return
    // Keep a roster-only conversation addressable while discovery catches up. A live profile takes precedence.
    rosterPeers.value[key] = { uid, ip: '', name: peer?.name || member?.name || senderName || uid,
      client: 'nwt', group: '', online: false, seen: 0 }
    open(key, activeKey.value, source?.id)
  }
  function markRead(ip: string): void {
    const entry = view.value.history?.find(e => nwtKey(e.contact) === ip)
    let incoming = entry?.lastReceivedId
    if (!incoming || view.value.historyStorageError) {
      const messages = view.value.messages
      for (let i = messages.length - 1; i >= 0; i--) {
        if (nwtMessageKey(messages[i]) === ip && messages[i].state === 'received') { incoming = messages[i].id; break }
      }
    }
    if (!incoming || incoming === lastRead.value[ip]) return
    if (view.value.mode === 'native' || entry) void window.pantry.readNwt(ip, incoming)
    lastRead.value[ip] = incoming
  }
  function match(query: string): NwtContact[] {
    const q = query.trim().toLowerCase()
    return contacts.value.filter(p => {
      const terms = isNwtGroup(p) ? [p.name, '内网通群 neiwangtong nwt group', ...p.members.map(m => m.name)]
        : [p.name, p.ip, p.group, p.client === 'nwt' ? '内网通 neiwangtong nwt' : p.client === 'unknown' ? '' : 'IP Messenger']
      return terms.some(v => v.toLowerCase().includes(q))
    })
  }
  return { view, activeKey, contacts, byKey, directoryExpanded, directoryPeers, directoryGroups, onlinePeers,
    recent, totalUnread, drafts, markRead, setChatSetting, match, start, stop, open, openMember, openCreatedGroup, reload }
})
