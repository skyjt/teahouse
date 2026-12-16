import type { ConversationUpdate, ConversationView } from '../../shared/ipc'
import { convRowToView, type ConvRepo } from '../store/conv-repo'

/** 三个服务在事务提交后共用一个批次。相同会话只读取最终状态。 */
export function batchConversationChanges(flush: (ids: Set<string>) => void) {
  let pending: Set<string> | undefined
  return (id: string): void => {
    if (!pending) {
      const batch = new Set<string>()
      pending = batch
      queueMicrotask(() => {
        pending = undefined
        flush(batch)
      })
    }
    pending.add(id)
  }
}

interface Options {
  repo: Pick<ConvRepo, 'get' | 'list' | 'unreadCounts'>
  canPublish(): boolean
  publish(update: ConversationUpdate): void
  setUnread(total: number): void
}

export class ConversationUpdates {
  private revision = 0
  private unread = new Map<string, number>()
  private total = 0
  private readonly pending = new Map<string, ConversationView | null>()
  private resetPending = false

  constructor(private readonly options: Options) {
    this.reloadUnread()
  }

  snapshot() {
    return { revision: this.revision, rows: this.options.repo.list().map(convRowToView) }
  }

  readonly changed = batchConversationChanges(ids => {
    const previous = this.total
    for (const id of ids) {
      const row = this.options.repo.get(id)
      const unread = row?.unread ?? 0
      this.total += unread - (this.unread.get(id) ?? 0)
      if (unread) this.unread.set(id, unread)
      else this.unread.delete(id)
      this.pending.set(id, row ? convRowToView(row) : null)
    }
    if (this.total !== previous) this.options.setUnread(this.total)
    this.flush()
  })

  private reloadUnread(): void {
    this.unread = this.options.repo.unreadCounts()
    this.total = 0
    for (const count of this.unread.values()) this.total += count
    this.options.setUnread(this.total)
  }

  /** 导入会改变任意数量的会话，下一次发布直接替换快照。 */
  reset(): void {
    this.reloadUnread()
    this.resetPending = true
    this.flush()
  }

  /** 隐藏期间按 ID 保留终态，恢复后只占一个版本。通知、托盘角标不等待窗口。 */
  flush(): void {
    if ((!this.pending.size && !this.resetPending) || !this.options.canPublish()) return
    this.revision++
    if (this.resetPending) {
      this.options.publish(this.snapshot())
    } else {
      const changed: ConversationView[] = []
      const removed: string[] = []
      for (const [id, row] of this.pending) {
        if (row) changed.push(row)
        else removed.push(id)
      }
      this.options.publish({ revision: this.revision, changed, removed })
    }
    this.pending.clear()
    this.resetPending = false
  }
}
