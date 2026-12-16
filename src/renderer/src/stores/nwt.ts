import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { createConversationDrafts } from '../utils/conversation-drafts'
import { nwtMatchRank, rankedPeople } from '../utils/person-filter'
import { snapshotList } from '../utils/nwt-snapshot'
import { nwtKey, nwtMessageKey, isNwtGroup, type NwtChatSetting, type NwtContact, type NwtMode, type NwtPeer, type NwtMessage, type NwtView } from '../../../shared/nwt'

/** 手动添加的同一个 IP 在两种兼容协议下可能指向不同的人。 */
export function nwtDraftKey(mode: NwtView['mode'], key: string): string {
  return (mode ?? 'ipmsg') + ':' + key
}

/** One subscription supplies contact discovery, recent chats, search and the open conversation. */
export const useNwtStore = defineStore('nwt', () => {
  const view = shallowRef<NwtView>({ targets: [], running: false, error: '', peers: [], messages: [] })
  const activeKey = ref('')
  const directoryExpanded = ref(false)
  const opened = shallowRef<Record<string, number>>({})
  const rosterPeers = ref<Record<string, NwtPeer>>({})
  const drafts = createConversationDrafts()
  const lastRead = shallowRef<Record<string, string>>({})
  const nameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  // 摘要和资料通过同一个快照下发。收信、已读和置顶等变化不应重排通讯录。
  const mode = computed(() => view.value.mode)
  const hasDraft = computed(() => {
    const protocol = mode.value
    return (key: string) => drafts.has(nwtDraftKey(protocol, key))
  })
  const history = computed(() => view.value.history ?? [])
  const archives = computed(() => new Map(history.value.map(e => [nwtKey(e.contact), e])))
  const profiles = snapshotList(() => history.value.map(e => e.contact))
  const leftGroups = snapshotList(() => history.value
    .filter(e => isNwtGroup(e.contact) && e.contact.state === 'left' && (e.opened || e.last)).map(e => e.contact))
  const peers = snapshotList(() => view.value.peers)
  const groups = snapshotList(() => view.value.groups ?? [])
  const targets = snapshotList(() => view.value.targets)
  const merged = computed(() => {
    const saved = new Map(profiles.value.map(p => [nwtKey(p), p]))
    for (const peer of peers.value) {
      const key = nwtKey(peer), old = saved.get(key)
      saved.set(key, peer.profilePending && old && !isNwtGroup(old) ? { ...old, ip: peer.ip, profilePending: true } : peer)
    }
    for (const group of groups.value) saved.set(nwtKey(group), group)
    const contacts: NwtContact[] = [...saved.values()].filter(p => !isNwtGroup(p) || p.state !== 'left')
    if (targets.value.length) {
      const known = new Set(contacts.flatMap(p => isNwtGroup(p) ? [] : [p.ip]))
      for (const ip of targets.value) {
        if (!known.has(ip)) contacts.push({ ip, name: ip, client: mode.value === 'native' ? 'unknown' : 'ipmsg', group: '', online: false, seen: 0 })
      }
    }
    return contacts
  })
  // 名字顺序未变时，上下线只需按原来的姓名排序分成两段，保留同名项的相对次序。
  const names = snapshotList(() => merged.value.map(p => p.name))
  const alphabetical = computed(() => {
    const list = names.value
    return list.map((_, i) => i).sort((a, b) => nameOrder.compare(list[a], list[b]))
  })
  const contacts = computed(() => {
    const list = merged.value, online: NwtContact[] = [], offline: NwtContact[] = []
    for (const i of alphabetical.value) {
      const p = list[i]
      if (p.online) online.push(p)
      else offline.push(p)
    }
    return online.concat(offline)
  })
  const byKey = computed(() => {
    const result = new Map(contacts.value.map(p => [nwtKey(p), p]))
    for (const group of leftGroups.value) {
      if (!result.has(nwtKey(group))) result.set(nwtKey(group), group)
    }
    if (mode.value === 'native') {
      for (const [key, peer] of Object.entries(rosterPeers.value)) {
        if (!result.has(key)) result.set(key, peer)
      }
    }
    return result
  })
  const directoryPeers = computed(() => contacts.value.filter((p): p is NwtPeer => !isNwtGroup(p)))
  const directoryGroups = computed(() => contacts.value.filter(isNwtGroup))
  const onlinePeers = computed(() => directoryPeers.value.filter(p => p.online).length)
  const live = snapshotList(() => view.value.messages)
  const storageError = computed(() => !!view.value.historyStorageError)
  const recent = computed(() => {
    const last = new Map<string, NwtMessage>()
    const unread = new Map<string, number>()
    const read = lastRead.value, openedAt = opened.value, entries = archives.value
    for (const m of live.value) {
      const key = nwtMessageKey(m)
      last.set(key, m)
      if (m.state === 'received') unread.set(key, m.id === read[key] ? 0 : (unread.get(key) ?? 0) + 1)
    }
    const rows = []
    for (const [key, peer] of byKey.value) {
      const entry = entries.get(key)
      if (entry?.hidden) continue
      const latest = entry?.last ?? last.get(key)
      const time = openedAt[key] || entry?.opened
      if (!time && !latest && !isNwtGroup(peer)) continue
      rows.push({ type: 'compat' as const, id: 'compat:' + key, peer, pinned: !!entry?.pinned, muted: !!entry?.muted,
        lastTs: latest?.at ?? time ?? peer.seen, last: latest, unread: entry && !storageError.value ? (entry.lastReceivedId === read[key] ? 0 : entry.unread) : unread.get(key) ?? 0 })
    }
    return rows
  })
  const totalUnread = computed(() => recent.value.reduce((n, conversation) => n + conversation.unread, 0))
  // 从最近会话移除后，仍可从同一人的茶话间资料页找回旧会话。
  function hasConversation(key: string): boolean {
    const entry = archives.value.get(key)
    return !!(entry?.opened || entry?.last || entry?.hidden || opened.value[key] || hasDraft.value(key)
      || live.value.some(message => nwtMessageKey(message) === key))
  }
  let generation = 0
  let unsubscribe: (() => void) | undefined
  let unsubscribeOpen: (() => void) | undefined
  let pendingOpen: { mode: NwtMode; key: string; open: (key: string) => void } | undefined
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
    if (previous.mode !== next.mode) lastRead.value = {}
    view.value = next
    if (activeKey.value && !byKey.value.has(activeKey.value)) activeKey.value = ''
    // 隐藏窗口可能尚未见过发信人。通知跳转只在最新快照生效后执行，避免与恢复显示时的刷新竞争。
    const target = pendingOpen
    pendingOpen = undefined
    if (target && target.mode === next.mode && byKey.value.has(target.key)) target.open(target.key)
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
    opened.value = { ...opened.value, [key]: Date.now() }
    activeKey.value = key
    // The native create reply follows the group event. Supersede any pre-invite snapshot.
    void reload()
  }
  function onVisibilityChange(): void {
    if (document.hidden || !refreshOnShow) return
    refreshOnShow = false
    void reload()
  }
  function start(openFromNotification?: (key: string) => void): void {
    if (unsubscribe) return
    document.addEventListener('visibilitychange', onVisibilityChange)
    unsubscribe = window.pantry.onNwtChanged(() => {
      // The main process keeps receiving and saving messages while the window is minimized.
      if (document.hidden) refreshOnShow = true
      else { refreshOnShow = false; void reload() }
    })
    if (openFromNotification) {
      unsubscribeOpen = window.pantry.onOpenNwtConv(target => {
        pendingOpen = { ...target, open: openFromNotification }
        void reload()
      })
    }
    void reload()
  }
  function stop(): void {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    refreshOnShow = false
    generation++
    pendingOpen = undefined
    unsubscribeOpen?.()
    unsubscribeOpen = undefined
    unsubscribe?.()
    unsubscribe = undefined
  }
  function open(ip: string, fromGroup?: string, messageId?: string): void {
    if (!byKey.value.has(ip)) return
    if (view.value.history && view.value.mode) void window.pantry.openNwtChat(view.value.mode, ip, fromGroup, messageId)
    if (opened.value[ip] == null) opened.value = { ...opened.value, [ip]: Date.now() }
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
  async function markRead(ip: string): Promise<void> {
    const entry = archives.value.get(ip)
    let incoming = entry?.lastReceivedId
    if (!incoming || view.value.historyStorageError) {
      const messages = view.value.messages
      for (let i = messages.length - 1; i >= 0; i--) {
        if (nwtMessageKey(messages[i]) === ip && messages[i].state === 'received') { incoming = messages[i].id; break }
      }
    }
    if (!incoming || incoming === lastRead.value[ip]) return
    const mode = view.value.mode
    lastRead.value = { ...lastRead.value, [ip]: incoming }
    if (mode !== 'native' && !entry) return
    // IPC 到达时窗口可能刚失焦。撤销该次乐观置读，重新聚焦后允许重试。
    let accepted = false
    try { accepted = await window.pantry.readNwt(ip, incoming) } catch { /* 窗口或服务正在关闭 */ }
    if (accepted === false && view.value.mode === mode && lastRead.value[ip] === incoming) {
      const next = { ...lastRead.value }
      delete next[ip]
      lastRead.value = next
    }
  }
  function match(query: string): NwtContact[] {
    if (!query.trim()) return [...contacts.value]
    return rankedPeople(contacts.value, p => nwtMatchRank(query, p))
  }
  return { view, activeKey, contacts, byKey, directoryExpanded, directoryPeers, directoryGroups, onlinePeers,
    recent, totalUnread, drafts, hasDraft, hasConversation, markRead, setChatSetting, match, start, stop, open, openMember, openCreatedGroup, reload }
})
