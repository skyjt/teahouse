import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { beforeEach, expect, it } from 'vitest'
import type { PeerView } from '../../../shared/ipc'
import { nwtKey, type NwtGroup, type NwtPeer } from '../../../shared/nwt'
import { usePendingAttachments } from '../utils/pending-attachments'
import { contactHits, matchedContactName, mergeContactHits } from '../utils/person-filter'
import { useDirectoryStore } from './directory'
import { nwtDraftKey, useNwtStore } from './nwt'
import { usePeersStore } from './peers'

const nodeId = 'abcde123-4321-4abc-a123-12345678abcd'
const uid = nodeId.replace(/-/g, '')
const peer: PeerView = {
  nodeId, nick: '林晓雨', remark: '', company: '', dept: '财务部', team: '', host: '',
  ip: '192.0.2.5', platform: 'win', avatar: -1, avatarHash: '', online: true, lastSeen: 1, ver: '', caps: []
}
const contact: NwtPeer = {
  uid, ip: peer.ip, name: peer.nick, group: '研发部', client: 'nwt', online: true, seen: 1, supportsGroup: true
}

beforeEach(() => {
  setActivePinia(createPinia())
  usePeersStore().peers = [peer]
  const nwt = useNwtStore()
  nwt.view = { ...nwt.view, mode: 'native', running: true, peers: [contact] }
})

it('双协议只计一人，仅内网通在线时切换入口，两端均离线仍能找到茶话间联系人', () => {
  const peers = usePeersStore(), nwt = useNwtStore(), directory = useDirectoryStore()
  expect(directory.ordinary).toEqual([peer])
  expect(directory.preferred(peers.peers[0])).toBe(peers.peers[0])
  expect(directory.compatPeers).toEqual([])
  expect(directory.aliases.get(directory.ordinary[0])).toBe(nwt.directoryPeers[0])
  expect(directory.identities.size).toBe(0)
  expect([directory.online, directory.total, directory.compatOnline]).toEqual([1, 1, 0])

  peers.peers = [{ ...peer, online: false, remark: '小林' }]
  expect(directory.ordinary).toEqual([])
  expect(directory.compatPeers).toEqual([contact])
  expect(directory.preferred(peers.peers[0])).toBe(nwt.directoryPeers[0])
  expect(directory.aliases.get(directory.compat[0])).toBe(peers.peers[0])
  expect([directory.online, directory.total, directory.compatOnline]).toEqual([1, 1, 1])

  nwt.view = { ...nwt.view, peers: [{ ...contact, online: false }] }
  expect(directory.ordinary[0].remark).toBe('小林')
  expect(directory.preferred(peers.peers[0])).toBe(peers.peers[0])
  expect(directory.compat).toEqual([])
  expect([directory.online, directory.total]).toEqual([0, 1])
  peers.peers = [peer]
  expect([directory.online, directory.total, directory.compatOnline]).toEqual([1, 1, 0])
})

it('合并搜索两个姓名、备注与地址，同分取最近聊天时间，首条仍打开当前优先的协议', () => {
  const peers = usePeersStore(), nwt = useNwtStore(), directory = useDirectoryStore()
  const alternate = { ...contact, name: '林老师', ip: '192.0.2.60' }
  const local = { ...peer, remark: '财务小林' }
  const other = { ...peer, nodeId: 'other', nick: '刘晓宇' }
  peers.peers = [other, local]
  nwt.view = { ...nwt.view, peers: [alternate] }
  const times = new Map([['single:other', 30], ['single:' + nodeId, 20], ['compat:nwt:' + uid, 40]])
  const search = (query: string) => mergeContactHits(contactHits(directory.ordinary, query, directory.aliases),
    contactHits(directory.compat, query, directory.aliases), times)
  expect(search('lxy')).toEqual([local, other])
  expect(search('lls')).toEqual([local])
  expect(search('192.0.2.60')).toEqual([local])
  expect(search('内网通')).toEqual([])
  expect(matchedContactName(local, 'lxy', alternate)).toBe(peer.nick)
  expect(matchedContactName(local, 'lls', alternate)).toBe(alternate.name)
  expect(matchedContactName(local, '财务', alternate)).toBe('')
  peers.peers = [other, { ...local, online: false }]
  expect(search('lxy')).toEqual([alternate, other])
  expect(search('ＣＷＸＬ')).toEqual([alternate])
  expect(matchedContactName(alternate, 'cwxl', local)).toBe(local.remark)
  expect(search('内网通')).toEqual([alternate])
})

it('仅发现过的联系人不显示旧会话入口，移出最近列表的内网通会话能从资料找回', () => {
  const nwt = useNwtStore(), key = nwtKey(contact)
  const entry = { contact, revision: 1, opened: 0, unread: 0 }
  nwt.view = { ...nwt.view, history: [entry] }
  expect(nwt.hasConversation(key)).toBe(false)
  nwt.view = { ...nwt.view, history: [{ ...entry, opened: 9, hidden: true }] }
  expect(nwt.recent).toHaveLength(0)
  expect(nwt.hasConversation(key)).toBe(true)
})

it('不依赖姓名、IP 或十六进制大小写，同名同 IP 的其他人保留同名标识', () => {
  const nwt = useNwtStore(), directory = useDirectoryStore()
  const other = { ...contact, uid: 'e'.repeat(32) }
  nwt.view = { ...nwt.view, peers: [{ ...contact, uid: uid.toUpperCase(), name: '小林', ip: '192.0.2.8' }, other] }
  usePeersStore().peers = [{ ...peer, nodeId: uid }]
  expect(directory.compatPeers).toEqual([other])
  expect(directory.identities.get(directory.ordinary[0])).toBe('财务部')
  expect(directory.identities.get(directory.compatPeers[0])).toBe('研发部')
  expect([directory.online, directory.total, directory.compatOnline]).toEqual([2, 2, 1])
})

it('协议不符、标识无效或多个节点映射到同一 UID 时不折叠', () => {
  const peers = usePeersStore(), nwt = useNwtStore(), directory = useDirectoryStore()
  nwt.view = { ...nwt.view, mode: 'ipmsg' }
  expect(directory.total).toBe(2)
  const invalid: Partial<NwtPeer>[] = [{ client: 'ipmsg' }, { client: 'unknown' }, { uid: undefined }, { uid: nodeId }]
  for (const fields of invalid) {
    nwt.view = { ...nwt.view, mode: 'native', peers: [{ ...contact, ...fields }] }
    expect(directory.total).toBe(2)
  }
  nwt.view = { ...nwt.view, peers: [contact, { ...contact, uid: uid.toUpperCase() }] }
  expect(directory.total).toBe(3)
  nwt.view = { ...nwt.view, peers: [contact] }
  peers.peers = [{ ...peer, nodeId: '-' + uid }]
  expect(directory.total).toBe(2)
  peers.peers = [peer, { ...peer, nodeId: uid }]
  expect(directory.total).toBe(3)
  expect(directory.aliases.size).toBe(0)
})

it('保留内网通群、建群候选、未读和草稿，聊天摘要变化不重建联系人列表', () => {
  const nwt = useNwtStore(), directory = useDirectoryStore()
  const group: NwtGroup = { kind: 'group', id: uid, owner: uid, name: '项目群', members: [{ id: uid, name: peer.nick }],
    state: 'joined', online: true, seen: 1 }
  const key = nwtKey(contact)
  const draft = ref('')
  const unbind = nwt.drafts.bind(nwtDraftKey('native', key), { draft, attachments: usePendingAttachments() })
  draft.value = '待发送'
  unbind()
  expect(nwt.hasConversation(key)).toBe(true)
  const entry = { contact, revision: 1, opened: 1, unread: 0 }
  nwt.view = { ...nwt.view, groups: [group], history: [entry] }
  const rows = directory.compat
  expect(rows).toEqual([group])
  expect(directory.total).toBe(1)
  expect(nwt.directoryPeers).toEqual([contact])
  const last = { id: 'msg', ip: peer.ip, conversation: key, at: 3, text: '历史记录', state: 'received' as const }
  nwt.view = { ...nwt.view, history: [{ ...entry, revision: 2, unread: 1, last, lastReceivedId: last.id }] }
  expect(directory.compat).toBe(rows)
  expect(nwt.byKey.get(key)).toEqual(contact)
  expect(nwt.recent.find(c => c.id === 'compat:' + key)).toMatchObject({ unread: 1, last })
  expect(nwt.totalUnread).toBe(1)
  expect(nwt.hasDraft(key)).toBe(true)
})
