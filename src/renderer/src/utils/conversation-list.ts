export const conversationFilters = ['all', 'unread', 'drafts'] as const
export type ConversationFilter = typeof conversationFilters[number]

/** 按钮左右键直接切换。展开菜单后，方向键和首尾键只移动焦点。 */
export function nextConversationFilter(current: string, key: string, open: boolean): ConversationFilter | undefined {
  const index = conversationFilters.findIndex(item => item === current)
  const length = conversationFilters.length
  if (key === 'ArrowRight' || (open && key === 'ArrowDown')) return conversationFilters[(index + 1) % length]
  if (key === 'ArrowLeft' || (open && key === 'ArrowUp')) return conversationFilters[(index + length - 1) % length]
  if (open && key === 'Home') return conversationFilters[0]
  if (open && key === 'End') return conversationFilters[length - 1]
}

export function orderConversations<T extends { pinned: boolean; lastTs: number }>(rows: T[]): T[] {
  return rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastTs - a.lastTs)
}

// 只对可见会话分组，保留原排序。未读和草稿可以重叠，计数单位都是会话。
export function conversationLists<T extends { unread: number }>(ordered: T[], hasDraft: (conv: T) => boolean) {
  const all = ordered.map(conv => ({ conv, draft: hasDraft(conv) }))
  return {
    all,
    unread: all.filter(row => row.conv.unread > 0),
    drafts: all.filter(row => row.draft)
  }
}
