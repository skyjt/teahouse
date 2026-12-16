import { describe, expect, it, vi } from 'vitest'
import type { ConversationUpdate } from '../../shared/ipc'
import type { ConvRow } from '../store/conv-repo'
import { ConversationUpdates } from './conversation-updates'

function row(id: string, unread: number): ConvRow {
  return {
    id, type: 'single', peer_or_group_id: id, last_ts: 10, last_seq: 1, unread,
    pinned: 0, muted: 0, mentioned: 0, draft: '', preview: '消息', preview_kind: 'text'
  }
}

function setup() {
  const rows = new Map([['a', row('a', 2)], ['b', row('b', 1)]])
  const repo = {
    list: vi.fn(() => [...rows.values()]),
    get: vi.fn((id: string) => rows.get(id)),
    unreadCounts: vi.fn(() => new Map([...rows].map(([id, item]) => [id, item.unread])))
  }
  const events: ConversationUpdate[] = []
  const totals: number[] = []
  let visible = true
  const updates = new ConversationUpdates({
    repo, canPublish: () => visible, publish: update => events.push(update),
    setUnread: count => totals.push(count)
  })
  return { rows, repo, events, totals, updates, visible: (value: boolean) => { visible = value } }
}

describe('主窗会话推送', () => {
  it('同一批次跨来源按 ID 去重，只查询有变化的行，删除也扣减未读', async () => {
    const { rows, repo, events, totals, updates } = setup()
    const chat = updates.changed
    const files = updates.changed
    chat('a')
    files('a')
    rows.set('a', { ...row('a', 4), last_seq: 12, mentioned: 1 })
    rows.delete('b')
    chat('b')
    expect(events).toHaveLength(0)
    await Promise.resolve()
    expect(repo.list).not.toHaveBeenCalled()
    expect(repo.get.mock.calls).toEqual([['a'], ['b']])
    expect(events).toMatchObject([{ revision: 1, changed: [{ id: 'a', unread: 4, lastSeq: 12, mentioned: true }], removed: ['b'] }])
    expect(totals).toEqual([3, 4])
    expect(updates.snapshot()).toMatchObject({ revision: 1, rows: [{ id: 'a', unread: 4 }] })
  })

  it('托盘实时计数，隐藏期间改动和删除重建只发最终一批', async () => {
    const { rows, events, totals, updates, visible } = setup()
    visible(false)
    for (const count of [3, 4, 5]) {
      rows.set('a', row('a', count))
      updates.changed('a')
      await Promise.resolve()
    }
    rows.delete('a')
    updates.changed('a')
    await Promise.resolve()
    rows.set('a', row('a', 0))
    rows.delete('b')
    updates.changed('a')
    updates.changed('b')
    await Promise.resolve()
    expect(totals).toEqual([3, 4, 5, 6, 1, 0])
    expect(events).toHaveLength(0)
    visible(true)
    updates.flush()
    updates.flush()
    expect(events).toMatchObject([{ revision: 1, changed: [{ id: 'a', unread: 0 }], removed: ['b'] }])
  })

  it('导入后重算角标，恢复时发送含后续变化的完整快照', async () => {
    const { rows, events, totals, updates, visible } = setup()
    visible(false)
    rows.clear()
    rows.set('c', row('c', 6))
    updates.reset()
    rows.set('c', row('c', 7))
    updates.changed('c')
    await Promise.resolve()
    expect(events).toHaveLength(0)
    expect(totals).toEqual([3, 6, 7])
    visible(true)
    updates.flush()
    expect(events).toEqual([updates.snapshot()])
    expect(events[0]).toMatchObject({ revision: 1, rows: [{ id: 'c', unread: 7 }] })
  })
})
