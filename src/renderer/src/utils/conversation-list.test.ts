import { computed, reactive } from 'vue'
import { expect, it, vi } from 'vitest'
import { conversationLists, nextConversationFilter, orderConversations } from './conversation-list'

it('漏斗按钮保留左右快速切换，上下键可回搜索或进入列表', () => {
  expect(nextConversationFilter('all', 'ArrowRight', false)).toBe('unread')
  expect(nextConversationFilter('all', 'ArrowLeft', false)).toBe('drafts')
  for (const key of ['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter']) {
    expect(nextConversationFilter('unread', key, false)).toBeUndefined()
  }
})

it('展开会话菜单后方向键循环，Home 和 End 跳到首尾', () => {
  expect(nextConversationFilter('drafts', 'ArrowDown', true)).toBe('all')
  expect(nextConversationFilter('all', 'ArrowUp', true)).toBe('drafts')
  expect(nextConversationFilter('unread', 'Home', true)).toBe('all')
  expect(nextConversationFilter('unread', 'End', true)).toBe('drafts')
  expect(nextConversationFilter('drafts', 'Escape', true)).toBeUndefined()
})

const recent = [
  { id: 'single:chen', pinned: false, lastTs: 45, unread: 4, muted: false },
  { id: 'group:design', pinned: true, lastTs: 27, unread: 0, muted: false },
  { id: 'compat:group:design', pinned: true, lastTs: 33, unread: 12, muted: true },
  { id: 'compat:nwt:chen', pinned: false, lastTs: 45, unread: 0, muted: false }
]

it('按会话计数，保留免打扰和重名的不同来源，未读与草稿可重叠', () => {
  const drafts = new Set(['group:design', 'compat:group:design', 'single:hidden'])
  const lists = conversationLists(orderConversations([...recent]), c => drafts.has(c.id))
  expect(lists.all.map(row => row.conv.id)).toEqual([
    'compat:group:design', 'group:design', 'single:chen', 'compat:nwt:chen'
  ])
  expect(lists.unread.map(row => row.conv.id)).toEqual(['compat:group:design', 'single:chen'])
  expect(lists.drafts.map(row => row.conv.id)).toEqual(['compat:group:design', 'group:design'])
  expect(lists.unread[0].draft).toBe(true)
  expect(lists.unread[0].conv.unread).toBe(12)
})

it('已读、草稿和隐藏变化独立更新，输入和置读不导致重排', () => {
  const visible = reactive(recent.map(c => ({ ...c })))
  const drafts = reactive(new Set<string>())
  const sort = vi.fn(() => orderConversations([...visible]))
  const ordered = computed(sort)
  const lists = computed(() => conversationLists(ordered.value, c => drafts.has(c.id)))
  expect(lists.value.drafts).toHaveLength(0)
  drafts.add('single:chen')
  visible[0].unread = 0
  expect(lists.value.unread).toHaveLength(1)
  expect(lists.value.drafts[0].conv).toBe(visible[0])
  drafts.delete('single:chen')
  expect(lists.value.drafts).toHaveLength(0)
  expect(sort).toHaveBeenCalledTimes(1)
  drafts.add('compat:group:design')
  const [hidden] = visible.splice(2, 1)
  expect(lists.value.unread).toHaveLength(0)
  expect(lists.value.drafts).toHaveLength(0)
  visible.push(hidden)
  expect(lists.value.drafts[0].conv).toBe(hidden)
})
