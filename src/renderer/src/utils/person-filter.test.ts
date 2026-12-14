import { createPinia, setActivePinia } from 'pinia'
import { expect, it } from 'vitest'
import type { PeerView } from '../../../shared/ipc'
import type { NwtGroup, NwtPeer } from '../../../shared/nwt'
import { useCabinetStore } from '../stores/cabinet'
import { usePeersStore } from '../stores/peers'
import { contactHits, filterPersonOption, mergeContactHits } from './person-filter'

const ordinary: PeerView = {
  nodeId: 'p', nick: '林晓雨', remark: '', company: '', dept: '财务部', team: '', host: '',
  ip: '192.0.2.5', platform: 'win', avatar: -1, avatarHash: '', online: false, lastSeen: 1, ver: '', caps: []
}
const compat: NwtPeer = {
  uid: 'p', ip: ordinary.ip, name: ordinary.nick, group: '设计部', client: 'nwt', online: true, seen: 99
}

it('跨来源按姓名得分、聊天时间、名单顺序排序，同名同地址也不合并', () => {
  const note = { ...ordinary, nodeId: 'note', nick: '小林', remark: '林小雨' }
  const exact = { ...ordinary, nodeId: 'exact', nick: 'LXY' }
  const prefix = { ...compat, uid: 'prefix', name: '林晓雨同事' }
  const address = { ...compat, uid: 'address', name: '其他人', group: 'LXY' }
  const peers = contactHits([ordinary, note, exact], 'lxy')
  const others = contactHits([address, prefix, compat], 'lxy')
  const recent = new Map([['compat:nwt:prefix', 99], ['compat:nwt:p', 30], ['single:p', 20]])
  expect(mergeContactHits(peers, others, recent)).toEqual([exact, compat, ordinary, note, prefix, address])
  recent.set('single:p', 40)
  expect(mergeContactHits(peers, others, recent)).toEqual([exact, ordinary, compat, note, prefix, address])
  expect(mergeContactHits(peers, others, new Map())).toEqual([exact, ordinary, note, compat, prefix, address])
})

it('同分的同名同事紧邻首条，其他结果仍按最近聊天时间排列', () => {
  const others = ['刘晓宇', '梁欣怡', '罗晓云', '林雪妍', '吕星宇', '陆晓燕']
    .map((name, index) => ({ ...compat, uid: 'c' + index, name }))
  const recent = new Map([compat, ...others].map((p, i) => ['compat:nwt:' + p.uid, 100 - i]))
  const result = mergeContactHits(contactHits([ordinary], 'lxy'), contactHits([compat, ...others], 'lxy'), recent)
  expect(result).toEqual([compat, ordinary, ...others])
})

it('先合并全部命中再分页，群成员的姓名匹配不能挤掉直接命中的联系人', () => {
  const group: NwtGroup = {
    kind: 'group', id: 'g', name: '讨论组', owner: 'p', members: [{ id: 'p', name: ordinary.nick }],
    state: 'joined', online: true, seen: 1
  }
  const many = Array.from({ length: 5000 }, (_, i) => ({ ...compat, uid: String(i), name: '林小雨' + i }))
  const ordered = mergeContactHits(contactHits([ordinary], 'lxy'), contactHits([group, ...many], 'lxy'),
    new Map([['compat:nwt:4999', 100]]))
  expect(ordered).toHaveLength(5002)
  expect(ordered.slice(0, 5)).toEqual([many[4999], ordinary, ...many.slice(0, 3)])
  expect(ordered.at(-1)).toBe(group)
})

it('文件柜授权能用备注或原昵称的首字母找到离线同事，保留原标签和授权目标', () => {
  setActivePinia(createPinia())
  usePeersStore().peers = [{
    nodeId: 'peer-1', nick: '李明', remark: '小王', company: '', dept: '', team: '', host: '',
    ip: '192.0.2.5', platform: 'win', avatar: -1, avatarHash: '', online: false, lastSeen: 1, ver: '', caps: []
  }]
  const [option] = useCabinetStore().grantCandidates
  expect(option).toMatchObject({ label: '小王（离线）', value: 'peer-1' })
  expect(filterPersonOption('LM', option)).toBe(true)
  expect(filterPersonOption('xw', option)).toBe(true)
  expect(filterPersonOption('离线', option)).toBe(true)
  expect(filterPersonOption('lx', option)).toBe(false)
})

it('导出会话选项只扩展姓名匹配，群名、预览和通用选项按原文检索', () => {
  const chat = { label: '李明 · 销售计划', personNames: ['李明', '张三'] }
  expect(filterPersonOption('zs', chat)).toBe(true)
  expect(filterPersonOption('销售', chat)).toBe(true)
  expect(filterPersonOption('xsjh', chat)).toBe(false)
  expect(filterPersonOption('xsq', { label: '销售群' })).toBe(false)
  expect(filterPersonOption('全部', { label: '全部会话' })).toBe(true)
})
