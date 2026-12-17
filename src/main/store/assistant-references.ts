import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isSourceRef, personalStyles, type AssistantSourceRef, type AssistantTodoStatus, type PersonalStyle } from '../../shared/assistant'
import { atomicWriteJson } from '../util/atomic-write'

// 单独按本机身份存放，聊天记录迁移不携带清单。文件中不写昵称、原话或进展。
export interface StoredReference extends AssistantSourceRef {
  fingerprint: string
}

export interface MemoryRecord extends StoredReference {
  createdAt: number
}

export interface HabitRecord extends StoredReference {
  applied?: PersonalStyle
}

export interface TodoRecord extends StoredReference {
  status: AssistantTodoStatus
  updatedAt: number
}

function validRecord(row: StoredReference): boolean {
  return isSourceRef(row) && typeof row.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(row.fingerprint)
}

class ReferenceFile<T extends StoredReference> {
  private readonly path: string
  constructor(root: string, selfId: string, kind: 'todos' | 'memories' | 'habits' | 'follow-ups', private valid: (item: T) => boolean) {
    if (!selfId) throw new Error('unavailable')
    const account = createHash('sha256').update(selfId).digest('hex')
    this.path = join(root, 'assistant-' + kind + '-' + account + '.json')
  }

  read(): T[] {
    try {
      const data = JSON.parse(readFileSync(this.path, 'utf8'))
      if (data.version !== 1 || !Array.isArray(data.items) || !data.items.every((row: T) => validRecord(row) && this.valid(row)) ||
          new Set(data.items.map((item: T) => item.msgId)).size !== data.items.length) {
        throw new Error('storage')
      }
      return data.items
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw new Error('storage')
    }
  }

  save(items: T[]): void {
    try {
      atomicWriteJson(this.path, { version: 1, items })
    } catch {
      throw new Error('storage')
    }
  }

  removeWhere(matches: (row: T) => boolean): boolean {
    const previous = this.read()
    const next = previous.filter(row => !matches(row))
    if (next.length !== previous.length) this.save(next)
    return next.length !== previous.length
  }
}

// 只存主动收起过的原话引用，无需保存提醒内容、类别或时间表。
export class AssistantFollowUpFile extends ReferenceFile<StoredReference> {
  constructor(root: string, selfId: string) {
    super(root, selfId, 'follow-ups', () => true)
  }
}

export class AssistantTodoFile extends ReferenceFile<TodoRecord> {
  constructor(root: string, selfId: string) {
    super(root, selfId, 'todos', row => ['pending', 'done', 'cancelled'].includes(row.status) &&
      Number.isSafeInteger(row.updatedAt))
  }
}

export class AssistantMemoryFile extends ReferenceFile<MemoryRecord> {
  constructor(root: string, selfId: string) {
    super(root, selfId, 'memories', row => Number.isSafeInteger(row.createdAt))
  }
}

export class AssistantHabitFile extends ReferenceFile<HabitRecord> {
  constructor(root: string, selfId: string) {
    super(root, selfId, 'habits', row => row.applied === undefined || personalStyles.includes(row.applied))
  }
}
