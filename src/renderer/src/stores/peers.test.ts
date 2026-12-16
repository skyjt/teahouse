import { createPinia, setActivePinia } from 'pinia'
import { isReactive } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { PeerView } from '../../../shared/ipc'
import { matchingPeers } from '../utils/person-filter'
import { recipientOptions } from '../utils/recipient-picker'
import { flushWindowResume } from '../utils/window-attention'
import { useDirectoryStore } from './directory'
import { useNwtStore } from './nwt'
import { usePeersStore } from './peers'

function peer(nodeId: string, nick: string, remark = ''): PeerView {
  return {
    nodeId, nick, remark, company: '', dept: '', team: '', host: 'hidden',
    ip: '192.0.2.5', platform: 'win', avatar: -1, avatarHash: '', online: true,
    lastSeen: 1, ver: '', caps: []
  }
}

afterEach(() => vi.unstubAllGlobals())

it('选人沿用完整通讯录的同名标识，离线和跨来源同名者不加入候选，备注改变后及时更新', () => {
  setActivePinia(createPinia())
  const local = usePeersStore()
  const nwt = useNwtStore()
  const directory = useDirectoryStore()
  const candidate = { ...peer('a', '小雨', '林晓雨'), dept: '产品部' }
  local.peers = [candidate]
  const options = () => recipientOptions(local.peers, [], undefined, directory.identities)
  expect(options()[0].identity).toBe('')
  const other = {
    uid: 'b'.repeat(32), name: '林晓雨', group: '研发部', online: false,
    client: 'nwt' as const, ip: '192.0.2.8', seen: 1
  }
  nwt.view = { ...nwt.view, mode: 'native', peers: [other] }
  expect(options().map(row => [row.id, row.identity])).toEqual([['a', '产品部']])
  expect(directory.identities.get(nwt.directoryPeers[0])).toBe('研发部')
  local.peers = [{ ...candidate, dept: '研发部' }]
  expect(options()[0].identity).toBe(candidate.ip)
  expect(directory.identities.get(nwt.directoryPeers[0])).toBe(other.ip)
  local.peers = [{ ...candidate, remark: '' }]
  expect(directory.identities.size).toBe(0)
})

it('初始通讯录迟到不覆盖推送，后续备注、离线状态和索引同时刷新', async () => {
  setActivePinia(createPinia())
  vi.stubGlobal('document', { hidden: false, addEventListener: vi.fn() })
  let update!: (peers: PeerView[]) => void
  const onPeersUpdated = vi.fn(listener => { update = listener })
  vi.stubGlobal('window', { pantry: {
    getPeers: async () => [peer('old', '李明')],
    onPeersUpdated
  } })
  const store = usePeersStore()
  const loading = store.init()
  update([peer('a', '张三')])
  await loading
  await store.init()
  expect(onPeersUpdated).toHaveBeenCalledTimes(1)
  expect(store.nameOf('a')).toBe('张三')
  expect(store.byId('old')).toBeUndefined()
  expect(store.onlineCount).toBe(1)
  expect(isReactive(store.peers[0])).toBe(false)
  update([{ ...peer('a', '张三', '老王'), online: false }])
  expect(store.onlineCount).toBe(0)
  expect(store.nameOf('a')).toBe('老王')
  expect(store.byId('a')?.online).toBe(false)
  for (const term of ['zs', 'ＬＷ', '2.5']) expect(matchingPeers(store.peers, term)).toEqual(store.peers)
  expect(matchingPeers(store.peers, 'hidden')).toEqual([])
})

it('相同快照保留引用，隐藏期间只应用最后一次在线状态和能力变化', async () => {
  setActivePinia(createPinia())
  let update!: (rows: PeerView[]) => void
  let visibility!: () => void
  const page = {
    hidden: false,
    addEventListener: (_: string, listener: () => void) => { visibility = listener }
  }
  const initial = () => [peer('a', '张三'), peer('b', '李四')]
  vi.stubGlobal('document', page)
  vi.stubGlobal('window', { requestAnimationFrame: vi.fn(), pantry: {
    getPeers: async () => initial(),
    onPeersUpdated: (listener: typeof update) => { update = listener }
  } })
  const store = usePeersStore()
  await store.init()
  const original = store.peers
  update(initial())
  expect(store.peers).toBe(original)
  page.hidden = true
  update([peer('a', '旧昵称')])
  update([peer('a', '张三'), { ...peer('b', '李四'), online: false, caps: ['file'] }])
  expect(store.peers).toBe(original)
  expect(store.onlineCount).toBe(2)
  page.hidden = false
  visibility()
  expect(store.peers).toBe(original)
  flushWindowResume()
  expect(store.byId('a')).toBe(original[0])
  expect(store.onlineCount).toBe(1)
  expect(store.byId('b')?.caps).toEqual(['file'])
  update([peer('a', '张三'), { ...peer('b', '李四'), online: false, caps: ['other'] }])
  visibility()
  expect(store.byId('b')?.caps).toEqual(['other'])
})

it('全量筛选后再分批，姓名优先，同分保持通讯录顺序', () => {
  const dept = Array.from({ length: 42 }, (_, i) => ({ ...peer(String(i), '同事'), dept: 'ZS' }))
  const all = [...dept, peer('a', '张三丰'), peer('b', '张三'), peer('c', '李明', '赵珊'), peer('d', 'ZS')]
  expect(matchingPeers(all, 'zs').map(p => p.nodeId))
    .toEqual(['d', 'b', 'c', 'a', ...dept.map(p => p.nodeId)])
})
