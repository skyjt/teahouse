import { computed } from 'vue'
import { defineStore } from 'pinia'
import type { PeerView } from '../../../shared/ipc'
import { isNwtGroup, type NwtContact, type NwtPeer } from '../../../shared/nwt'
import { contactIdentities } from '../utils/contact-identity'
import { usePeersStore } from './peers'
import { useNwtStore } from './nwt'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const uid = /^[a-f0-9]{32}$/i

// 茶话间原生兼容服务以去掉连字符的 nodeId 注册。只认一对一的标识，不用姓名或 IP 推断。
function uniqueIndex<T>(people: T[], keyOf: (peer: T) => string | undefined) {
  const index = new Map<string, T | null>()
  for (const person of people) {
    const key = keyOf(person)?.toLowerCase()
    if (key) index.set(key, index.has(key) ? null : person)
  }
  return index
}

// 先按完整通讯录区分同名，再由各入口决定哪些人可以选。
export const useDirectoryStore = defineStore('directory', () => {
  const peers = usePeersStore()
  const nwt = useNwtStore()
  const mode = computed(() => nwt.view.mode)
  const nodes = computed(() => uniqueIndex(peers.peers, p =>
    uuid.test(p.nodeId) ? p.nodeId.replace(/-/g, '') : uid.test(p.nodeId) ? p.nodeId : undefined))
  const native = computed(() => uniqueIndex(nwt.directoryPeers, p =>
    p.client === 'nwt' && p.uid && uid.test(p.uid) ? p.uid : undefined))

  // 仅在联系人入口折叠。通知、已有会话、各自的群成员和草稿仍使用原协议的键。
  const links = computed(() => {
    const aliases = new Map<PeerView | NwtContact, PeerView | NwtPeer>()
    const fallbacks = new Map<PeerView, NwtPeer>()
    const hiddenCompat = new Set<NwtContact>()
    if (mode.value === 'native' && nwt.directoryPeers.length && peers.peers.length) {
      const byUid = nodes.value
      for (const [id, compat] of native.value) {
        const peer = byUid.get(id)
        if (!peer || !compat) continue
        if (!peer.online && compat.online) {
          aliases.set(compat, peer)
          fallbacks.set(peer, compat)
        } else {
          aliases.set(peer, compat)
          hiddenCompat.add(compat)
        }
      }
    }
    return { aliases, fallbacks, hiddenCompat }
  })
  const aliases = computed(() => links.value.aliases)
  function preferred(peer: PeerView) {
    return links.value.fallbacks.get(peer) ?? peer
  }
  const ordinary = computed(() => {
    const { fallbacks } = links.value
    return fallbacks.size ? peers.peers.filter(p => !fallbacks.has(p)) : peers.peers
  })
  const compat = computed(() => {
    const { hiddenCompat } = links.value
    return hiddenCompat.size ? nwt.contacts.filter(p => !hiddenCompat.has(p)) : nwt.contacts
  })
  const compatPeers = computed(() => links.value.hiddenCompat.size
    ? compat.value.filter((p): p is NwtPeer => !isNwtGroup(p)) : nwt.directoryPeers)
  const compatOnline = computed(() => links.value.hiddenCompat.size
    ? compatPeers.value.reduce((n, p) => n + Number(p.online), 0) : nwt.onlinePeers)
  // 只有离线的普通联系人可能被隐藏。
  const online = computed(() => peers.onlineCount + compatOnline.value)
  const total = computed(() => ordinary.value.length + compatPeers.value.length)
  const identities = computed(() => contactIdentities([...peers.peers, ...nwt.byKey.values()], aliases.value))
  return { ordinary, compat, compatPeers, compatOnline, online, total, aliases, identities, preferred }
})
