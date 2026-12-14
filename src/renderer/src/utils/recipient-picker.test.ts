import { describe, expect, it } from 'vitest'
import { MAX_FORWARD_TARGETS, type GroupView, type PeerView } from '../../../shared/ipc'
import {
  forwardTargets, matchingRecipients, recipientDetail, recipientOptions, remainingRecipients,
  toggleRecipient, validRecipients
} from './recipient-picker'

function peer(nodeId: string, overrides: Partial<PeerView> = {}): PeerView {
  return {
    nodeId,
    nick: `昵称-${nodeId}`,
    remark: '',
    company: '',
    dept: '',
    team: '',
    host: `${nodeId}.local`,
    avatar: 0,
    avatarHash: '',
    platform: 'mac',
    ip: '192.168.1.10',
    online: true,
    lastSeen: 1,
    ver: '0.41.0',
    caps: [],
    ...overrides
  }
}

describe('建群、邀请与转发的选人名单', () => {
  const peers = [
    peer('node-a', {
      nick: '小明',
      remark: '产品明哥',
      company: '茶话科技',
      dept: '产品部',
      team: '增长组',
      ip: '10.0.0.21',
      host: 'ming-mac'
    }),
    peer('node-b', {
      nick: '小华',
      remark: '设计华姐',
      company: '点心工作室',
      dept: '设计部',
      team: '体验组',
      ip: '10.0.0.22',
      host: 'hua-pc',
      online: false
    })
  ]

  it.each([
    ['产品明哥', 'node-a'],
    ['小明', 'node-a'],
    [' XM ', 'node-a'],
    ['sjhj', 'node-b'],
    ['小明 茶话科技', 'node-a'],
    ['茶话科技', 'node-a'],
    ['产品部', 'node-a'],
    ['增长组', 'node-a'],
    ['10.0.0.21', 'node-a'],
    ['ming-mac', 'node-a'],
    ['设计华姐', 'node-b']
  ])('按备注、昵称、组织、IP 或主机名搜索：%s', (query, nodeId) => {
    const rows = matchingRecipients(recipientOptions(peers), query)
    expect(rows.map(row => row.id)).toEqual([nodeId])
  })

  it('不按机构首字母匹配，也不让已入群的联系人重新成为候选', () => {
    expect(matchingRecipients(recipientOptions(peers), 'chkj')).toEqual([])
    expect(matchingRecipients(recipientOptions(peers, ['node-a']), 'xm')).toEqual([])
  })

  it('保留离线候选，昵称命中时同时保留备注、组织和地址', () => {
    const rows = recipientOptions(peers, ['node-a'])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ name: '设计华姐', source: { nodeId: 'node-b', online: false } })
    expect(recipientDetail(rows[0], 'Ｘ Ｈ')).toEqual({
      alias: '小华', detail: '设计部', full: '设计华姐 · 小华 · 点心工作室 · 设计部 · 体验组 · 10.0.0.22'
    })
    expect(recipientDetail(rows[0], 'hua-pc').detail).toBe('hua-pc')
  })

  it('同名的标识不受筛选范围影响，优先显示部门，重名同部门才显示 IP', () => {
    const options = recipientOptions([
      ...peers,
      peer('c', { nick: '设计华姐', dept: '设计部', ip: '10.0.0.33' }),
      peer('d', { nick: '设计华姐', dept: '财务部' })
    ])
    expect(matchingRecipients(options, 'sjhj').map(row => row.identity)).toEqual(['10.0.0.22', '10.0.0.33', '财务部'])
    expect(matchingRecipients(options, '体验组')[0].identity).toBe('10.0.0.22')
    expect(recipientDetail(options[1], '体验组').detail).toBe('10.0.0.22 · 体验组')
  })

  it('建群、排除群成员后的邀请和转发保留同一人的辨认信息', () => {
    const twins = [
      peer('first', { nick: '林晓雨', dept: '产品部', ip: '10.0.0.31' }),
      peer('second', { nick: '林晓雨', dept: '产品部', ip: '10.0.0.32' })
    ]
    const create = recipientOptions(twins)
    const invite = recipientOptions(twins, ['first'])
    const forward = recipientOptions(twins, [], [])
    expect(invite.map(row => row.id)).toEqual(['second'])
    for (const options of [create, invite, forward]) {
      const row = matchingRecipients(options, 'ＬＸＹ').find(item => item.source === twins[1])!
      expect(row.identity).toBe('10.0.0.32')
      expect(recipientDetail(row, '').detail).toBe(row.identity)
      expect(recipientDetail(row, 'lxy').detail).toBe(row.identity)
    }
  })

  it('内网通同名按分组辨认，使用 uid 选人', () => {
    const p = { uid: 'p', group: '一组', name: '林晓雨', online: true, ip: '10.0.0.1', seen: 1, client: 'nwt' as const }
    const options = recipientOptions([p, { ...p, uid: 'q', group: '二组', ip: '10.0.0.2' }])
    expect(matchingRecipients(options, 'lxy').map(row => row.identity)).toEqual(['一组', '二组'])
    expect(matchingRecipients(options, '二组').map(row => row.id)).toEqual(['q'])
  })

  it('搜索时把同分的同名联系人提到首条旁边，保留其他顺序和默认名单', () => {
    const first = peer('a', { nick: '林晓雨', dept: '产品部' })
    const others = Array.from({ length: 42 }, (_, i) => peer(String(i), { nick: '李小宇' + i }))
    const last = peer('b', { nick: '林晓雨', dept: '研发部', online: false })
    const all = [first, ...others, last]
    const options = recipientOptions(all)
    expect(matchingRecipients(options, 'lxy').map(row => row.source)).toEqual([first, last, ...others])
    expect(matchingRecipients(options, '').map(row => row.source)).toEqual(all)
  })

  it('不把同名但低分的部门命中或同名讨论组提前到姓名命中前', () => {
    const first = peer('a', { nick: '林晓雨', remark: '值班' })
    const other = peer('b', { nick: '李小宇' })
    const third = peer('c', { nick: '罗小宇' })
    const low = peer('d', { nick: '值班', dept: 'LXY' })
    const options = recipientOptions([first, other, third, low], [], [
      { groupId: 'g', name: '值班', amMember: true } as GroupView
    ])
    expect(matchingRecipients(options, 'lxy').map(row => row.id))
      .toEqual(['single:a', 'single:b', 'single:c', 'single:d'])
    expect(matchingRecipients(options, '值班').map(row => row.id))
      .toEqual(['single:a', 'single:d', 'group:g'])
  })

  it('跨搜索结果保留多选，支持取消并遵守剩余人数上限', () => {
    let selectedIds = toggleRecipient([], 'node-a', 2)
    expect(matchingRecipients(recipientOptions(peers), '设计').map(row => row.id)).toEqual(['node-b'])
    selectedIds = toggleRecipient(selectedIds, 'node-b', 2)
    expect(selectedIds).toEqual(['node-a', 'node-b'])
    expect(toggleRecipient(selectedIds, 'node-c', 2)).toEqual(selectedIds)
    expect(toggleRecipient(selectedIds, 'node-a', 2)).toEqual(['node-b'])
  })

  it('群成员或剩余名额变化时清理选择', () => {
    const byId = new Map(recipientOptions([...peers, peer('node-c')], ['node-b']).map(row => [row.id, row]))
    expect(validRecipients(['node-a', 'node-b', 'node-a', 'node-c'], byId, 2)).toEqual(['node-a', 'node-c'])
    expect(validRecipients(['node-a'], byId, 0)).toEqual([])
  })

  it('部分转发成功后只重试未成功会话，失败保留名单，全部成功清空', () => {
    const ids = ['single:abc', 'group:abc', 'single:c']
    const retry = remainingRecipients(ids, [{ convId: 'single:abc' }])
    expect(forwardTargets(retry)).toEqual([{ type: 'group', id: 'abc' }, { type: 'single', id: 'c' }])
    expect(remainingRecipients(ids, [])).toEqual(ids)
    expect(remainingRecipients(ids, ids.map(convId => ({ convId })))).toEqual([])
  })

  it('转发同 ID 的联系人和讨论组各自独立，只允许已加入的群，转发附件也保留完整联系人标识', () => {
    const id = 'test:42'
    const group = { groupId: id, name: '茶话项目组', amMember: true } as GroupView
    const people = [peer(id)]
    const rows = recipientOptions(people, [], [group, { ...group, groupId: 'other', amMember: false }])
    expect(forwardTargets(rows.map(row => row.id))).toEqual([{ type: 'single', id }, { type: 'group', id }])
    expect(matchingRecipients(rows, '项目组').map(row => row.id)).toEqual(['group:' + id])
    const files = recipientOptions(people, [], [])
    expect(forwardTargets(files.map(row => row.id))).toEqual([{ type: 'single', id }])
    const current = new Map(files.map(row => [row.id, row]))
    expect(validRecipients(rows.map(row => row.id), current, MAX_FORWARD_TARGETS)).toEqual(['single:' + id])
    const full = Array.from({ length: 50 }, (_, i) => 'single:' + i)
    expect(toggleRecipient(full, 'group:one', MAX_FORWARD_TARGETS)).toEqual(full)
  })
})
