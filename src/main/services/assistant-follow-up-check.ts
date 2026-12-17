import { isSourceRef, type AssistantFollowUp, type AssistantFollowUpRequest, type AssistantTodo } from '../../shared/assistant'
import type { AssistantFollowUpFile, AssistantTodoFile, StoredReference } from '../store/assistant-references'
import type { AssistantContext } from './assistant-context'
import { followUps } from './assistant-follow-ups'
import { sourceOf } from './assistant-progress'
import { fingerprint, matches } from './assistant-references'

function request(raw: unknown): AssistantFollowUpRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('parameters')
  const op = raw as AssistantFollowUpRequest
  if (op.action === 'check' && typeof op.convId === 'string' && op.convId.length <= 128 &&
      /^(single|group):[^\s\x00-\x1f\x7f-\x9f]+$/.test(op.convId)) return op
  if (op.action === 'dismiss' && isSourceRef(op.source)) return op
  throw new Error('parameters')
}

/** 不调用模型、不写清单。收起时重新核对当前原话，只写入本机引用。 */
export function localFollowUp(
  raw: unknown, context: AssistantContext, excluded: Set<string>, todoFile: AssistantTodoFile,
  dismissed: AssistantFollowUpFile
): AssistantFollowUp | null {
  const op = request(raw)
  const convId = op.action === 'check' ? op.convId : op.source.convId
  if (excluded.has(convId)) throw new Error('excluded')
  const now = Date.now()
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  const start = day.setDate(day.getDate() - 6)
  const rows = context.followUpText(convId, start, now)
  if (!rows.length && op.action === 'check') return null
  const byId = new Map(rows.map(row => [row.msgId, row]))
  const verified = (ref: StoredReference) => {
    const row = byId.get(ref.msgId)
    return matches(row, ref) && fingerprint(row) === ref.fingerprint ? row : undefined
  }
  const todos: AssistantTodo[] = []
  for (const record of todoFile.read()) {
    const row = verified(record)
    if (row) todos.push({ source: sourceOf(row), status: record.status, updatedAt: record.updatedAt })
  }
  const candidates = followUps(rows, todos, now)
  if (!candidates.length && op.action === 'check') return null
  const saved = dismissed.read()
  if (op.action === 'check') {
    const closed = new Set(saved.filter(verified).map(ref => ref.msgId))
    return candidates.find(item => !closed.has(item.source.msgId)) ?? null
  }
  const { source } = op
  const row = byId.get(source.msgId)
  if (!matches(row, source) || !candidates.some(item => item.source.msgId === source.msgId)) throw new Error('stale')
  const { seq, msgId, ts } = row
  const keep = saved.filter(ref => ref.ts >= start && ref.msgId !== msgId && !excluded.has(ref.convId))
  dismissed.save([{ convId, seq, msgId, ts, fingerprint: fingerprint(row) }, ...keep.slice(0, 511)])
  return null
}
