import { createHash } from 'node:crypto'
import type { AssistantSourceRef } from '../../shared/assistant'
import type { Evidence } from './assistant-context'

export function fingerprint(row: Pick<Evidence, 'authorId' | 'mine' | 'text'>): string {
  // 导入历史时即使 ID、序号和时间相同，也不能把状态转移给另一段原话或另一位作者。
  return createHash('sha256').update(JSON.stringify([row.authorId, row.mine, row.text])).digest('hex')
}

export function matches(row: Evidence | undefined, ref: AssistantSourceRef): row is Evidence {
  return !!row && row.convId === ref.convId && row.msgId === ref.msgId && row.seq === ref.seq && row.ts === ref.ts
}
