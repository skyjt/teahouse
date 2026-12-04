import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { NwtMessage, NwtPeer, NwtView } from '../../../shared/nwt'

/** One subscription supplies contact discovery, recent chats, search and the open conversation. */
export const useNwtStore = defineStore('nwt', () => {
  const view = shallowRef<NwtView>({ targets: [], running: false, error: '', peers: [], messages: [] })
  const activeIp = ref('')
  const opened = ref<Record<string, number>>({})
  const lastRead = ref<Record<string, string>>({})
  const contacts = computed(() => {
    const map = new Map(view.value.peers.map(p => [p.ip, p]))
    for (const ip of view.value.targets) {
      if (!map.has(ip)) map.set(ip, { ip, name: ip, client: 'ipmsg', group: '', online: false, seen: 0 })
    }
    return [...map.values()].sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name))
  })
  const byIp = computed(() => new Map(contacts.value.map(p => [p.ip, p])))
  const recent = computed(() => {
    const last = new Map<string, NwtMessage>()
    const unread = new Map<string, number>()
    for (const m of view.value.messages) {
      last.set(m.ip, m)
      if (m.state === 'received') unread.set(m.ip, m.id === lastRead.value[m.ip] ? 0 : (unread.get(m.ip) ?? 0) + 1)
    }
    return contacts.value.filter(p => opened.value[p.ip] || last.has(p.ip)).map(peer => ({
      type: 'compat' as const, id: 'compat:' + peer.ip, peer, pinned: false,
      lastTs: last.get(peer.ip)?.at ?? opened.value[peer.ip], last: last.get(peer.ip), unread: unread.get(peer.ip) ?? 0
    }))
  })
  const totalUnread = computed(() => recent.value.reduce((n, conversation) => n + conversation.unread, 0))
  let generation = 0
  let unsubscribe: (() => void) | undefined
  async function reload(): Promise<void> {
    const run = ++generation
    const next = await window.pantry.getNwt()
    if (run !== generation) return
    view.value = next
    if (activeIp.value && !byIp.value.has(activeIp.value)) activeIp.value = ''
  }
  function start(): void {
    if (unsubscribe) return
    unsubscribe = window.pantry.onNwtChanged(() => { void reload() })
    void reload()
  }
  function stop(): void { generation++; unsubscribe?.(); unsubscribe = undefined }
  function open(ip: string): void {
    if (!byIp.value.has(ip)) return
    opened.value[ip] ??= Date.now()
    activeIp.value = ip
  }
  function markRead(ip: string): void {
    const messages = view.value.messages
    for (let index = messages.length - 1; index >= 0; index--) {
      const m = messages[index]
      if (m.ip === ip && m.state === 'received') { lastRead.value[ip] = m.id; break }
    }
  }
  function match(query: string): NwtPeer[] {
    const q = query.trim().toLowerCase()
    return contacts.value.filter(p => [p.name, p.ip, p.group, p.client === 'nwt' ? '内网通 neiwangtong nwt' : 'IP Messenger'].some(v => v.toLowerCase().includes(q)))
  }
  return { view, activeIp, contacts, byIp, recent, totalUnread, markRead, match, start, stop, open, reload }
})
