import { describe, expect, it } from 'vitest'
import type { PeerView } from '../../../shared/ipc'
import type { NwtGroup, NwtPeer } from '../../../shared/nwt'
import { chatSubtitle, contactIdentities, searchContactDetail } from './contact-identity'

const local: PeerView = {
  nodeId: 'p1', nick: '小雨', remark: '林晓雨', dept: '财务部', company: '西区', team: '',
  host: 'host', avatar: -1, avatarHash: '', ip: '192.0.2.1', platform: 'mac',
  online: true, lastSeen: 0, ver: '', caps: []
}
const compat: NwtPeer = {
  name: '林晓雨', group: '设计部', client: 'nwt', ip: '192.0.2.2', online: false, seen: 0
}

describe('搜索结果的身份摘要', () => {
  it('按姓名或首字母搜索时保留简短部门，悬停仍可核对完整资料', () => {
    const peer = { ...local, team: '结算组' }
    expect(searchContactDetail(peer, 'LXY')).toEqual({
      detail: '财务部', full: '西区 · 财务部 · 结算组 · 192.0.2.1'
    })
    expect(searchContactDetail(compat, '林晓雨')).toEqual({ detail: '设计部', full: '设计部 · 192.0.2.2' })
    expect(searchContactDetail({ ...compat, group: '' }, 'lxy').detail).toBe(compat.ip)
  })

  it('按公司、团队、地址查找时，结果行直接显示命中字段', () => {
    const peer = { ...local, team: 'East' }
    expect(searchContactDetail(peer, '西区').detail).toBe('西区')
    expect(searchContactDetail(peer, ' EAST ').detail).toBe('East')
    expect(searchContactDetail(peer, '192.0.').detail).toBe(peer.ip)
    expect(searchContactDetail(compat, '192.0.').detail).toBe(compat.ip)
  })

  it('同名时保留区分身份的字段，命中同一字段不重复', () => {
    expect(searchContactDetail(local, '财务', local.ip).detail).toBe('192.0.2.1 · 财务部')
    expect(searchContactDetail(local, '192.0.', local.ip).detail).toBe(local.ip)
    expect(searchContactDetail(compat, '设计', compat.group).detail).toBe('设计部')
  })

  it('折叠双协议后仍展示命中的另一端地址或部门，平时沿用当前入口的组织信息', () => {
    expect(searchContactDetail(local, compat.ip, undefined, compat).detail).toBe(compat.ip)
    expect(searchContactDetail(compat, '财务', undefined, local).detail).toBe(local.dept)
    expect(searchContactDetail(local, '小雨', undefined, compat).detail).toBe(local.dept)
  })
})

describe('私聊副标题', () => {
  it('在线时只显示组织，悬停仍可核对地址，省去已在标题显示的地址', () => {
    expect(chatSubtitle(local.nick, local)).toEqual({ text: '财务部', full: '在线 · 192.0.2.1 · 财务部' })
    expect(chatSubtitle(compat.ip, { ...compat, online: true })).toEqual({ text: '设计部', full: '在线 · 设计部' })
    expect(chatSubtitle(compat.ip, { ...compat, group: '', online: true }).text).toBe('')
    expect(chatSubtitle(compat.name, { ...compat, group: '', online: true }).full).toBe('在线 · 192.0.2.2')
  })
  it('与目录共用跨协议同名标注，重名且同部门时直接显示地址', () => {
    const other = { ...compat, group: local.dept }
    const ids = contactIdentities([local, other])
    expect(chatSubtitle(local.remark, local, ids.get(local)).text).toBe(local.ip)
    expect(chatSubtitle(other.name, other, ids.get(other))).toEqual({
      text: '离线 · 192.0.2.2', full: '离线 · 192.0.2.2 · 财务部'
    })
  })
  it('离线或状态未定时明示原因，避免误判为在线', () => {
    expect(chatSubtitle(compat.name, compat).text).toBe('离线 · 设计部')
    expect(chatSubtitle(compat.name, { ...compat, online: true }, undefined, '待确认').text).toBe('待确认 · 设计部')
  })
})

describe('同名联系人提示', () => {
  it('跨来源比较实际显示名，优先显示部门、分组', () => {
    const identities = contactIdentities([local, compat])
    expect(identities.get(local)).toBe('财务部')
    expect(identities.get(compat)).toBe('设计部')
    expect(contactIdentities([{ ...local, remark: '' }, compat]).size).toBe(0)
  })

  it('组织相同或为空时显示 IP，保留同名组内其余有区分度的部门', () => {
    const other = { ...compat, ip: '192.0.2.3', group: ' 设计部 ' }
    const unknown = { ...compat, ip: '192.0.2.4', group: '' }
    const identities = contactIdentities([local, compat, other, unknown])
    expect(identities.get(local)).toBe('财务部')
    for (const peer of [compat, other, unknown]) expect(identities.get(peer)).toBe(peer.ip)
  })

  it('同名群聊不会给个人增加标记', () => {
    const group: NwtGroup = {
      kind: 'group', id: 'g1', name: compat.name, owner: 'p1', members: [],
      state: 'joined', online: true, seen: 0
    }
    expect(contactIdentities([group, compat]).size).toBe(0)
  })

  it('长部门名在截断前无法区分时显示 IP，完整名称仍可搜索和查看', () => {
    const a = { ...local, ip: '192.0.2.3', dept: '电子设备制造与精密工程技术服务一部' }
    const b = { ...compat, group: '电子设备制造与精密工程技术服务二部' }
    const identities = contactIdentities([a, b, local])
    expect(identities.get(a)).toBe(a.ip)
    expect(identities.get(b)).toBe(b.ip)
    expect(identities.get(local)).toBe(local.dept)
    expect(searchContactDetail(b, '二部', identities.get(b))).toEqual({
      detail: b.ip + ' · ' + b.group, full: b.group + ' · ' + b.ip
    })
  })

  it('英文部门仍可用可见的后缀区分', () => {
    const a = { ...local, dept: 'Engineering A' }
    const b = { ...compat, group: 'Engineering B' }
    const identities = contactIdentities([a, b])
    expect(identities.get(a)).toBe(a.dept)
    expect(identities.get(b)).toBe(b.group)
  })
})
