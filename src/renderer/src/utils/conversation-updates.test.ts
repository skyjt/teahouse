import { computed, shallowReactive, shallowRef } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { ConversationSnapshot, ConversationUpdate, ConversationView } from '../../../shared/ipc'
import { conversationLists } from './conversation-list'
import { patchConversations, subscribeConversations } from './conversation-updates'

function row(id: string, lastTs: number): ConversationView {
  return {
    id, type: 'single', peerId: id, lastTs, lastSeq: 4, pinned: false, muted: false,
    mentioned: false, unread: 0, preview: id, previewMessage: { kind: 'text', text: id }
  }
}

function source() {
  let receive!: (update: ConversationUpdate) => void
  let reply!: (snapshot: ConversationSnapshot) => void
  const api = {
    onConvsUpdated: (listener: typeof receive) => {
      receive = listener
      return () => {}
    },
    conversationSnapshot: vi.fn(() => new Promise<ConversationSnapshot>(resolve => { reply = resolve }))
  }
  const applied: ConversationUpdate[] = []
  const ready = subscribeConversations(api, update => applied.push(update))
  return { receive, api, ready, applied, resolve: (revision: number) => reply({ revision, rows: [] }) }
}

describe('会话版本和局部合并', () => {
  it('订阅早于首屏读取，忽略快照已包含的推送及重复推送', async () => {
    const { receive, resolve, ready, applied, api } = source()
    receive({ revision: 4, changed: [row('a', 2)], removed: [] })
    receive({ revision: 5, changed: [row('b', 3)], removed: [] })
    resolve(4)
    await ready
    receive({ revision: 5, changed: [], removed: ['b'] })
    expect(api.conversationSnapshot).toHaveBeenCalledOnce()
    expect(applied.map(update => update.revision)).toEqual([4, 5])
    expect(applied[1]).toMatchObject({ changed: [{ id: 'b' }] })
  })

  it('缺口只触发一次重读，保留重读在途的新变化，完整快照可跨版本', async () => {
    const { receive, resolve, ready, applied, api } = source()
    resolve(0)
    await ready
    receive({ revision: 2, changed: [row('c', 1)], removed: [] })
    receive({ revision: 3, changed: [], removed: ['a'] })
    receive({ revision: 4, changed: [row('d', 2)], removed: [] })
    expect(api.conversationSnapshot).toHaveBeenCalledTimes(2)
    resolve(3)
    await Promise.resolve()
    receive({ revision: 7, rows: [row('e', 5)] })
    receive({ revision: 5, changed: [], removed: ['e'] })
    expect(applied.map(update => update.revision)).toEqual([0, 3, 4, 7])
    expect(api.conversationSnapshot).toHaveBeenCalledTimes(2)
  })

  it('单行改变保留其他行和预览引用，未读变化不重复扫描草稿，清除陈旧预览', () => {
    const a = shallowReactive(row('a', 20)), b = shallowReactive(row('b', 10))
    const current = [a, b], previous = b.previewMessage
    const byId = new Map(current.map(item => [item.id, item]))
    const hasDraft = vi.fn(() => false)
    const ordered = shallowRef(current)
    const lists = computed(() => conversationLists(ordered.value, hasDraft))
    expect(lists.value.unread).toHaveLength(0)
    const changed = { ...a, lastTs: 30, unread: 1, preview: '', previewMessage: undefined, lastSeq: undefined }
    ordered.value = patchConversations(current, byId, [changed], [])
    expect(ordered.value).toBe(current)
    expect(a.previewMessage).toBeUndefined()
    expect(a.lastSeq).toBeUndefined()
    expect(lists.value.unread[0].conv).toBe(a)
    expect(hasDraft).toHaveBeenCalledTimes(2)
    expect(b.previewMessage).toBe(previous)
  })

  it('插入、置顶、静音、时间重排和移除保持与全量相同的排序', () => {
    let rows: ConversationView[] = []
    const merge = (changed: ConversationView[], removed: string[] = []) => {
      rows = patchConversations(rows, new Map(rows.map(item => [item.id, item])), changed, removed)
      return rows.map(item => item.id)
    }
    expect(merge([row('a', 2), row('b', 4)])).toEqual(['b', 'a'])
    expect(merge([{ ...row('a', 2), pinned: true, muted: true }])).toEqual(['a', 'b'])
    expect(merge([row('c', 7)], ['b'])).toEqual(['a', 'c'])
    expect(rows[0].muted).toBe(true)
    expect(merge([row('a', 1)])).toEqual(['c', 'a'])
    expect(merge([row('a', 9)])).toEqual(['a', 'c'])
  })
})
