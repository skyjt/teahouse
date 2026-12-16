import type DatabaseT from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import type { Profile } from '../../shared/protocol'
import { PeerRegistry } from '../net/peer-registry'
import { SearchService } from './search'

function emptyDb(): DatabaseT.Database {
  return {
    prepare: () => ({
      all: () => [],
      get: () => undefined
    })
  } as unknown as DatabaseT.Database
}

function profile(nodeId: string, nick: string, overrides: Partial<Profile> = {}): Profile {
  return {
    nodeId,
    nick,
    company: '',
    dept: '',
    team: '',
    avatar: -1,
    profileRev: 1,
    host: 'lujuntiandeMacBook-Air.local',
    platform: 'mac',
    tcpPort: 18888,
    ver: '0.44.1-test',
    caps: [],
    ...overrides
  }
}

describe('SearchService 全局联系人搜索', () => {
  it('联系人结果只展示当前资料公开的 MAC，撤销后不再返回地址', () => {
    const mac = '02:11:22:33:44:55'
    const registry = new PeerRegistry('node-self')
    const search = new SearchService(emptyDb(), registry)
    registry.touch('user', '10.0.0.2', 10001, profile('user', '张三', { mac }))
    expect(search.query('zs').peers[0].mac).toBe(mac)
    registry.touch('user', '10.0.0.2', 10001, profile('user', '张三', { profileRev: 2 }))
    expect(search.query('zs').peers[0].mac).toBeUndefined()
  })

  it('主窗口只请求历史时跳过通讯录，默认查询仍返回联系人', () => {
    const registry = new PeerRegistry('node-self')
    registry.touch('nick', '127.0.0.1', 10001, profile('nick', '张三'))
    const list = vi.spyOn(registry, 'list')
    const search = new SearchService(emptyDb(), registry)
    expect(search.query('zs', 'history')).toEqual({ peers: [], messageGroups: [], files: [] })
    expect(list).not.toHaveBeenCalled()
    expect(search.query('zs').peers.map(p => p.nodeId)).toEqual(['nick'])
  })

  it('先按昵称与备注匹配质量排序，再截取 20 个联系人，组织信息只匹配原文', () => {
    const registry = new PeerRegistry('node-self')
    for (let i = 1; i <= 22; i++) {
      const id = `org-${i}`
      registry.touch(id, `127.0.0.${i}`, 10000 + i, profile(id, `同事${i}`, { dept: 'ZS Team' }))
    }
    registry.touch('nick', '127.0.0.23', 10023, profile('nick', '张三'))
    registry.touch('remark', '127.0.0.24', 10024, profile('remark', '小王'))
    registry.touch('org', '127.0.0.25', 10025, profile('org', '小周', { company: '招商银行' }))
    const search = new SearchService(emptyDb(), registry, id => id === 'remark' ? '赵四' : '')
    const results = search.query(' zS ').peers
    expect(results).toHaveLength(20)
    expect(results.slice(0, 2).map(p => p.nodeId).sort()).toEqual(['nick', 'remark'])
    expect(search.query('招商').peers.map(p => p.nodeId)).toEqual(['org'])
    expect(search.query('zsyh').peers).toEqual([])
    expect(search.query('张三').peers.map(p => p.nodeId)).toEqual(['nick'])
  })

  it('忽略共享主机名，并保留昵称、备注、组织与 IP 匹配', () => {
    const registry = new PeerRegistry('node-self')
    registry.touch('node-nick', '127.0.0.1', 10001, profile('node-nick', 'juntian1'))
    registry.touch(
      'node-org',
      '127.0.0.2',
      10002,
      profile('node-org', '组织成员', { company: 'Juntian 工作室' })
    )
    registry.touch(
      'node-remark',
      '127.0.0.3',
      10003,
      profile('node-remark', '备注成员', {
        avatar: 61,
        avatarHash: 'a'.repeat(64)
      })
    )
    registry.touch('node-host-only', '127.0.0.4', 10004, profile('node-host-only', 'test1'))
    const remarks = new Map([['node-remark', 'juntian 备注']])
    const search = new SearchService(emptyDb(), registry, (nodeId) => remarks.get(nodeId) ?? '')

    const ids = search.query('juntian').peers.map((peer) => peer.nodeId)
    expect(ids).toHaveLength(3)
    expect(ids).toEqual(expect.arrayContaining(['node-nick', 'node-org', 'node-remark']))
    expect(ids).not.toContain('node-host-only')
    expect(search.query('127.0.0.4').peers.map((peer) => peer.nodeId)).toEqual(['node-host-only'])
    expect(search.query('juntian 备注').peers[0]).toMatchObject({
      nodeId: 'node-remark',
      remark: 'juntian 备注',
      avatar: 61,
      avatarHash: 'a'.repeat(64)
    })
  })
})

describe('SearchService 会话内搜索', () => {
  it('相同 SQL 形状复用 prepared statement', () => {
    let conversationPrepareCount = 0
    const db = {
      prepare(sql: string) {
        if (sql.includes('conv_id = @convId')) conversationPrepareCount += 1
        return {
          all: () => [],
          get: () => undefined
        }
      }
    } as unknown as DatabaseT.Database
    const search = new SearchService(db, new PeerRegistry('node-self'))

    search.conversation({ convId: 'single:node-bob', query: '会议', kind: 'all' })
    search.conversation({ convId: 'single:node-bob', query: '项目', kind: 'all' })

    expect(conversationPrepareCount).toBe(1)
  })
})
