import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isNwtGroup, type NwtView } from '../../../shared/nwt'
import { useNwtStore } from './nwt'

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => vi.unstubAllGlobals())

it('shows the detected client in contacts, search and recents with independent unread counts', async () => {
  const ip = '192.0.2.11'
  const view: NwtView = { running: true, error: '', targets: ['192.0.2.12'], peers: [
    { ip, client: 'nwt', name: '内勤 A', group: '办公室', seen: 1, online: true }
  ], messages: [{ id: 'first', ip, at: 2, state: 'received', text: '你好' }] }
  vi.stubGlobal('window', { pantry: { getNwt: async () => structuredClone(view) } })
  const store = useNwtStore()
  await store.reload()
  expect(store.directoryExpanded).toBe(false)
  expect(store.directoryPeers.map(p => p.ip)).toEqual([ip, '192.0.2.12'])
  expect(store.onlinePeers).toBe(1)
  expect(store.contacts.map(p => !isNwtGroup(p) && p.client)).toEqual(['nwt', 'ipmsg'])
  expect(store.match('NWT').map(p => !isNwtGroup(p) && p.ip)).toEqual([ip])
  expect(store.match('办公室')).toHaveLength(1)
  expect(store.match('.12')[0]).toMatchObject({ client: 'ipmsg' })
  store.open(ip)
  expect(store.activeKey).toBe(ip)
  expect(store.totalUnread).toBe(1)
  store.markRead(ip)
  view.messages.push({ id: 'second', ip, at: 3, state: 'received', text: '文件', file: { name: '截图.png', size: 72, state: 'offered' } })
  await store.reload()
  expect(store.recent[0]).toMatchObject({ peer: { ip, client: 'nwt' }, last: { id: 'second' }, unread: 1 })
  store.open('203.0.113.1')
  expect(store.activeKey).toBe(ip)
})

it('keeps native group invitations and direct messages from the same IP in separate conversations', async () => {
  const uid = 'a'.repeat(32), gid = 'b'.repeat(32), ip = '192.0.2.11'
  const groupKey = 'group:' + gid, peerKey = 'nwt:' + uid
  const view: NwtView = { mode: 'native', running: true, error: '', targets: [ip],
    peers: [{ uid, ip, client: 'nwt', name: '原厂 A', group: '', online: true, seen: 1, supportsFile: true }],
    groups: [{ kind: 'group', id: gid, name: '原厂讨论组', owner: uid, state: 'invited', members: [], online: true, seen: 2 }],
    messages: [] }
  const readNwt = vi.fn()
  vi.stubGlobal('window', { pantry: { getNwt: async () => structuredClone(view), readNwt } })
  const store = useNwtStore()
  await store.reload()
  expect(store.directoryPeers).toHaveLength(1)
  expect(store.directoryGroups.map(group => group.id)).toEqual([gid])
  expect(store.onlinePeers).toBe(1)
  store.directoryExpanded = true
  expect(store.recent[0].id).toBe('compat:' + groupKey)
  view.groups![0].state = 'joined'
  view.messages.push({ id: 'direct', ip, at: 3, text: '私聊', conversation: peerKey, state: 'received' },
    { id: 'group', ip, at: 4, text: '群聊', conversation: groupKey, state: 'received' })
  await store.reload()
  store.open(groupKey)
  store.markRead(groupKey)
  expect(store.totalUnread).toBe(1)
  expect(store.recent.find(c => c.id === 'compat:' + peerKey)?.last?.text).toBe('私聊')
  view.peers[0].ip = '192.0.2.18'
  await store.reload()
  expect(store.byKey.get(peerKey)?.name).toBe('原厂 A')
  expect(store.activeKey).toBe(groupKey)
  view.peers[0].online = false
  view.groups![0].state = 'left'
  await store.reload()
  expect(store.directoryExpanded).toBe(true)
  expect(store.onlinePeers).toBe(0)
  expect(store.directoryGroups).toHaveLength(0)
})

it('opens a roster-only member by UID, then reuses the same chat after discovery and an address change', async () => {
  const first = 'a'.repeat(32), second = 'b'.repeat(32), self = 'c'.repeat(32), gid = 'd'.repeat(32)
  const view: NwtView = { selfUid: self, mode: 'native', running: true, error: '', targets: [], peers: [], messages: [],
    groups: [{ kind: 'group', id: gid, owner: self, state: 'joined', name: '工作组', online: true, seen: 1,
      members: [self, first, second].map(id => ({ id, name: '小李' })) }] }
  vi.stubGlobal('window', { pantry: { getNwt: async () => structuredClone(view) } })
  const store = useNwtStore()
  await store.reload()
  store.open('group:' + gid)
  store.openMember(self)
  store.openMember('absent')
  expect(store.activeKey).toBe('group:' + gid)
  store.openMember(second)
  expect(store.activeKey).toBe('nwt:' + second)
  expect(store.byKey.get(store.activeKey)).toMatchObject({ uid: second, name: '小李', online: false, ip: '' })
  expect(store.directoryPeers).toHaveLength(0)
  view.peers.push({ uid: first, ip: '192.0.2.8', online: true, seen: 2, name: '小李', group: '', client: 'nwt' },
    { uid: second, ip: '192.0.2.9', online: true, seen: 2, name: '新昵称', group: '', client: 'nwt' })
  await store.reload()
  expect(store.byKey.get(store.activeKey)).toMatchObject({ uid: second, name: '新昵称', ip: '192.0.2.9', online: true })
  view.peers[1].ip = '192.0.2.12'
  await store.reload()
  expect(store.byKey.get(store.activeKey)).toMatchObject({ ip: '192.0.2.12' })
  expect(store.recent.filter(c => c.id === 'compat:nwt:' + second)).toHaveLength(1)

  // A departed sender is still identified by the received message, even if the roster has moved on.
  view.groups![0].members = view.groups![0].members.filter(m => m.id !== first)
  await store.reload()
  store.open('group:' + gid)
  store.openMember(first)
  expect(store.activeKey).toBe('group:' + gid)
  view.messages.push({ id: 'from-first', conversation: 'group:' + gid, sender: '小李', senderUid: first,
    ip: view.peers[0].ip, at: 5, state: 'received', text: '之前的群消息' })
  await store.reload()
  store.openMember(first)
  expect(store.activeKey).toBe('nwt:' + first)
})

it('restores offline chats, contacts without messages and read counts without waiting for discovery', async () => {
  const uid = 'ab'.repeat(16), key = 'nwt:' + uid, ip = '192.0.2.22'
  const contact = { uid, ip, name: '财务同事', client: 'nwt' as const, group: '', online:false, seen:1920 }
  const last = { id:'saved', ip, conversation:key, at:3000, text:'历史记录', state:'received' as const }
  const view: NwtView = {mode:'native', running:false, targets:[], peers:[], messages:[], error:'',
    history:[{contact, revision:1, opened:2000, unread:3, last, lastReceivedId:last.id},
      {contact:{...contact, uid:'cd'.repeat(16), name:'未聊过的成员'}, revision:0, opened:0, unread:0},
      {contact:{...contact, uid:'ef'.repeat(16), name:'打开过的会话'}, revision:0, opened:1500, unread:0}]}
  const readNwt = vi.fn(), openNwtChat = vi.fn()
  vi.stubGlobal('window',{pantry:{getNwt:async () => structuredClone(view),readNwt,openNwtChat}})
  const store = useNwtStore()
  await store.reload()
  expect(store.directoryPeers).toHaveLength(3)
  expect(store.recent).toHaveLength(2)
  expect(store.totalUnread).toBe(3)
  store.open(key); store.markRead(key)
  expect(store.totalUnread).toBe(0)
  expect(readNwt).toHaveBeenCalledWith(key,'saved')
  view.peers = [{...contact, ip:'192.0.2.53', name:'192.0.2.53', profilePending:true}]
  await store.reload()
  expect(store.byKey.get(key)).toMatchObject({name:'财务同事',ip:'192.0.2.53',online:false})
  view.peers = [{...contact, ip:'192.0.2.53', name:'新昵称', online:true}]
  await store.reload()
  expect(store.activeKey).toBe(key)
  expect(store.recent.filter(c => c.id==='compat:'+key)).toHaveLength(1)
  expect(store.byKey.get(key)?.name).toBe('新昵称')
})

it('merges presence changes into the cached directory without requesting unchanged history again', async () => {
  const first = { uid: 'a'.repeat(32), ip: '192.0.2.1', name: '缓存姓名', group: '', seen: 5, online: false, client: 'nwt' } as const
  const second = { ...first, uid: 'b'.repeat(32), ip: '192.0.2.2' }
  const fields = { mode: 'native', running: true, error: '', messages: [], targets: [], historyRevision: 4 }
  const getNwt = vi.fn().mockResolvedValueOnce({ ...fields, peers: [first, second], peersRevision: 1, history: [{ contact: first, opened: 1, revision: 0, unread: 0 }] })
    .mockResolvedValueOnce({ ...fields, peersRevision: 2, peersDelta: true, peers: [{ ...second, online: true }] })
    .mockResolvedValueOnce({ ...fields, peersRevision: 2, peersDelta: true, peers: [] })
  vi.stubGlobal('window', { pantry: { getNwt } })
  const s = useNwtStore()
  await s.reload()
  await s.reload()
  expect(getNwt).toHaveBeenLastCalledWith({ mode: 'native', historyRevision: 4, peersRevision: 1 })
  const old = s.view.peers
  await s.reload()
  expect(s.view.peers).toBe(old)
  expect(s.directoryPeers.map(p => [p.uid, p.online])).toEqual([[second.uid, true], [first.uid, false]])
  expect(s.recent[0].peer.name).toBe('缓存姓名')
})

it('keeps removed chats in the directory and restores a pinned, muted chat on a new message', async () => {
  const key = 'nwt:' + 'a'.repeat(32)
  const contact = { uid: key.slice(4), ip: '192.0.2.30', name: '同事', group: '', client: 'nwt' as const, online: false, seen: 1 }
  const entry = { contact, opened: 1, revision: 0, unread: 1, hidden: false, pinned: true, muted: true }
  const getNwt = async (): Promise<NwtView> => ({ mode: 'native', running: false, error: '', targets: [], peers: [], messages: [], history: [{...entry}] })
  const setNwtChatSetting = vi.fn(async () => { entry.hidden = true; return true })
  vi.stubGlobal('window', { pantry: { getNwt, setNwtChatSetting, openNwtChat: vi.fn() } })
  const store = useNwtStore()
  await store.reload()
  store.open(key)
  expect(store.recent[0]).toMatchObject({ pinned: true, muted: true })
  expect(await store.setChatSetting(key, 'hidden', true)).toBe(true)
  expect(setNwtChatSetting).toHaveBeenCalledWith('native', key, 'hidden', true)
  expect(store.activeKey).toBe('')
  expect(store.recent).toEqual([])
  expect(store.byKey.get(key)?.name).toBe('同事')
  entry.hidden = false
  await store.reload()
  expect(store.recent[0]).toMatchObject({ pinned: true, muted: true })
})

it('coalesces background presence and message changes into one refresh on restore', async () => {
  const page = Object.assign(new EventTarget(), { hidden: false })
  vi.stubGlobal('document', page)
  const ip = '192.0.2.9'
  const response: NwtView = { running: true, error: '', targets: [ip], peers: [], messages: [] }
  const getNwt = vi.fn(async () => structuredClone(response))
  let changed: () => void = () => {}
  const unsubscribe = vi.fn()
  vi.stubGlobal('window', { pantry: { getNwt, onNwtChanged: (listener: () => void) => { changed = listener; return unsubscribe } } })
  const store = useNwtStore()
  store.start()
  store.start()
  await Promise.resolve()
  expect(getNwt).toHaveBeenCalledTimes(1)
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange'))
  response.messages.push({ id: 'incoming', ip, at: 2, state: 'received', text: '收到' })
  for (let i = 0; i < 25; i++) changed()
  expect(getNwt).toHaveBeenCalledTimes(1)
  page.hidden = false
  page.dispatchEvent(new Event('visibilitychange'))
  page.dispatchEvent(new Event('visibilitychange'))
  await Promise.resolve()
  expect(getNwt).toHaveBeenCalledTimes(2)
  expect(store.totalUnread).toBe(1)
  changed()
  expect(getNwt).toHaveBeenCalledTimes(3)
  page.hidden = true
  changed()
  store.stop()
  page.hidden = false
  page.dispatchEvent(new Event('visibilitychange'))
  expect(getNwt).toHaveBeenCalledTimes(3)
  expect(unsubscribe).toHaveBeenCalledTimes(1)
})
