import { describe, expect, it } from 'vitest'
import type { PeerView } from '../../../shared/ipc'
import { buildContactDirectory } from './contact-directory'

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
