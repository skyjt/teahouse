import { describe, expect, it } from 'vitest'
import type { PeerView } from '../../../shared/ipc'
import { buildContactDirectory, directoryRows } from './contact-directory'

function peer(nodeId: string, company: string, dept = '', team = '', online = false): PeerView {
  return {
    nodeId,
    nick: `nick-${nodeId}`,
    remark: '',
    company,
    dept,
    team,
    host: nodeId,
    avatar: 0,
    avatarHash: '',
    platform: 'mac',
    ip: '192.0.2.1',
    online,
    lastSeen: 0,
    ver: '1',
    caps: []
  }
}

describe('buildContactDirectory', () => {
  it('builds ordered branches, skips empty levels, counts online peers and preserves peer order', () => {
    const companyOnly = peer('company-only', 'Acme', '', 'ignored-team')
    const deptOnly = peer('dept-only', 'Acme', 'Engineering', '', true)
    const teamFirst = peer('team-first', 'Acme', 'Engineering', 'Core', true)
    const teamSecond = peer('team-second', 'Acme', 'Engineering', 'Core')
    const beta = peer('beta', 'Beta')
    const ungrouped = peer('ungrouped', '', 'stray-dept', 'stray-team', true)

    const roots = buildContactDirectory(
      [beta, teamSecond, companyOnly, teamFirst, ungrouped, deptOnly],
      'zh-CN',
      '未分组'
    )

    expect(roots.map(branch => branch.label)).toEqual(['Acme', 'Beta', '未分组'])
    expect(roots.map(branch => branch.level)).toEqual([0, 0, 0])

    const acme = roots[0]
    expect([acme.online, acme.total]).toEqual([2, 4])
    expect(acme.peers.map(p => p.nodeId)).toEqual(['company-only'])
    expect(acme.groups.map(branch => branch.label)).toEqual(['Engineering'])

    const engineering = acme.groups[0]
    expect(engineering.level).toBe(1)
    expect([engineering.online, engineering.total]).toEqual([2, 3])
    expect(engineering.peers.map(p => p.nodeId)).toEqual(['dept-only'])

    const core = engineering.groups[0]
    expect(core.label).toBe('Core')
    expect(core.level).toBe(2)
    expect([core.online, core.total]).toEqual([1, 2])
    expect(core.peers.map(p => p.nodeId)).toEqual(['team-second', 'team-first'])

    expect(roots[1].peers.map(p => p.nodeId)).toEqual(['beta'])
    expect(roots[2].peers.map(p => p.nodeId)).toEqual(['ungrouped'])
    expect(roots[2].groups).toEqual([])
  })

  it('uses collision-safe structural keys for names containing separators', () => {
    const roots = buildContactDirectory([
      peer('slash-company', 'a/x'),
      peer('slash-dept', 'a', 'x')
    ], 'en', 'Ungrouped')

    expect(roots.map(branch => branch.key)).toEqual([
      JSON.stringify(['a']),
      JSON.stringify(['a/x'])
    ])
    expect(roots[0].groups[0].key).toBe(JSON.stringify(['a', 'x']))
    expect(roots[0].groups[0].key).not.toBe(roots[1].key)
  })
})

describe('directoryRows', () => {
  it('先列直属成员和显示更多，再列子组。折叠上级后仍记得下级状态和分批进度', () => {
    const people = Array.from({ length: 81 }, (_, i) => peer(String(i), 'A'))
    const roots = buildContactDirectory([...people, peer('nested', 'A', 'B', 'C')], 'en', 'Ungrouped')
    const company = roots[0]
    const team = company.groups[0].groups[0]
    const collapsed = new Set<string>()
    const limits = new Map<string, number>()
    const rows = () => directoryRows(roots, collapsed, limits, 40)
    expect(rows().slice(40).map(r => r.kind)).toEqual(['peer', 'more', 'group', 'group', 'peer'])
    expect(rows()[41]).toMatchObject({ kind: 'more', remaining: 41 })
    limits.set(company.key, 80)
    collapsed.add(team.key)
    collapsed.add(company.key)
    expect(rows()).toHaveLength(1)
    collapsed.delete(company.key)
    expect(rows()[81]).toMatchObject({ kind: 'more', remaining: 1 })
    expect(rows().at(-1)).toMatchObject({ kind: 'group', expanded: false })
    collapsed.clear()
    limits.set(company.key, 120)
    const all = rows()
    expect(all.filter(r => r.kind === 'peer')).toHaveLength(82)
    expect(all.some(r => r.kind === 'more')).toBe(false)
    expect(new Set(all.map(r => r.key)).size).toBe(all.length)
  })

  it('按组限制人数，不会把整个通讯录截到第一批', () => {
    const people = Array.from({ length: 1000 }, (_, i) =>
      peer(String(i), 'A', String(Math.floor(i / 50)), String(Math.floor(i / 10))))
    const rows = directoryRows(buildContactDirectory(people, 'en', 'Ungrouped'), new Set(), new Map(), 40)
    expect(rows.filter(r => r.kind === 'peer')).toHaveLength(1000)
    expect(rows.filter(r => r.kind === 'group')).toHaveLength(121)
  })
})
