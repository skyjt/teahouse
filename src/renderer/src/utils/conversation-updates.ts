import { markRaw, shallowReactive } from 'vue'
import type { ConversationUpdate, ConversationView, PantryApi } from '../../../shared/ipc'
import { compareConversations, orderConversations } from './conversation-list'

/** 只替换有变化的行属性。预览是只读值，列表顺序只依赖置顶和时间。 */
export function patchConversations(
  current: ConversationView[], byId: ReadonlyMap<string, ConversationView>,
  changed: ConversationView[], removed: string[]
): ConversationView[] {
  const added: ConversationView[] = []
  let reorder = false
  for (const next of changed) {
    const row = byId.get(next.id)
    if (!row) {
      added.push(shallowReactive(next))
      continue
    }
    if (row.pinned !== next.pinned || row.lastTs !== next.lastTs) reorder = true
    Object.assign(row, next, { lastSeq: next.lastSeq, previewMessage: next.previewMessage })
  }
  if (!added.length && !removed.length) {
    if (!reorder) return current
    // 连续收同一人的消息，通常只是首行时间戳变化。
    if (changed.length === 1) {
      const row = byId.get(changed[0].id)!
      const i = current.indexOf(row)
      if ((!i || compareConversations(current[i - 1], row) <= 0) &&
          (i === current.length - 1 || compareConversations(row, current[i + 1]) <= 0)) return current
    }
  }
  const deleted = new Set(removed)
  const rows = current.filter(row => !deleted.has(row.id)).concat(added)
  if (reorder || added.length) orderConversations(rows)
  return markRaw(rows)
}

/** 先订阅再拉取。快照请求在途时保留后续版本，遗漏版本时用数据库快照重新对齐。 */
export function subscribeConversations(
  api: Pick<PantryApi, 'conversationSnapshot' | 'onConvsUpdated'>,
  apply: (update: ConversationUpdate) => void
): Promise<void> {
  let revision = -1
  let waiting: ConversationUpdate[] | undefined

  function receive(update: ConversationUpdate): void {
    if (update.revision <= revision) return
    if (waiting) {
      waiting.push(update)
      return
    }
    if (!('rows' in update) && update.revision !== revision + 1) {
      void reload().catch(error => console.error('[chat] 重新读取会话失败', error))
      return
    }
    apply(update)
    revision = update.revision
  }

  async function reload(): Promise<void> {
    const queue: ConversationUpdate[] = []
    waiting = queue
    try {
      const snapshot = await api.conversationSnapshot()
      apply(snapshot)
      revision = snapshot.revision
    } finally {
      waiting = undefined
    }
    for (const change of queue) receive(change)
  }

  api.onConvsUpdated(receive)
  return reload()
}
