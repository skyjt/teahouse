import { isSourceRef, type AssistantMemory, type AssistantMemoryRequest, type AssistantSourceRef } from '../../shared/assistant'
import { AssistantMemoryFile, type MemoryRecord } from '../store/assistant-references'
import type { AssistantContext, Evidence } from './assistant-context'
import { sourceOf } from './assistant-progress'
import { fingerprint, matches } from './assistant-references'

function request(raw: unknown): AssistantMemoryRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('parameters')
  const op = raw as AssistantMemoryRequest
  if (op.action === 'list') return { action: 'list' }
  if ((op.action !== 'remember' && op.action !== 'forget') || !isSourceRef(op.source)) throw new Error('parameters')
  const { convId, msgId, seq, ts } = op.source
  return { action: op.action, source: { convId, msgId, seq, ts } }
}

function verified(item: MemoryRecord, row: Evidence | undefined): row is Evidence {
  return matches(row, item) && fingerprint(row) === item.fingerprint
}

/** 先按本次检索的会话、时间及排除规则收窄引用，再批量取回原话。不会把整份清单附到提示词里。 */
export function recallMemories(
  file: AssistantMemoryFile, context: AssistantContext, excluded: Set<string>, convId?: string, day?: [number, number]
): Evidence[] {
  const refs = file.read().filter(item => !excluded.has(item.convId) && (!convId || item.convId === convId) &&
    (!day || (item.ts >= day[0] && item.ts < day[1])))
  const rows = new Map(context.referenceSources(refs).map(row => [row.msgId, row]))
  const result: Evidence[] = []
  for (const ref of refs) {
    const row = rows.get(ref.msgId)
    if (verified(ref, row)) result.push(row)
  }
  return result
}

export function personalMemories(
  raw: unknown, file: AssistantMemoryFile, context: AssistantContext, excluded: Set<string>,
  forgotten: (convId: string) => void
): AssistantMemory[] {
  const op = request(raw)
  if (op.action !== 'list' && excluded.has(op.source.convId)) throw new Error('excluded')
  const saved = file.read()
  const refs: AssistantSourceRef[] = saved.filter(item => !excluded.has(item.convId))
  if (op.action === 'remember' && !refs.some(item => item.msgId === op.source.msgId)) refs.push(op.source)
  const rows = new Map(context.referenceSources(refs).map(row => [row.msgId, row]))
  const items = saved.filter(item => verified(item, rows.get(item.msgId)))
  let changed = saved.length !== items.length
  if (op.action !== 'list') {
    const source = rows.get(op.source.msgId)
    const index = items.findIndex(item => item.msgId === op.source.msgId)
    if (!matches(source, op.source) || (index < 0 && saved.some(item => item.msgId === op.source.msgId))) {
      if (changed) file.save(items)
      throw new Error('stale')
    }
    if (op.action === 'remember' && index < 0) {
      items.unshift({ ...op.source, fingerprint: fingerprint(source), createdAt: Date.now() })
      changed = true
    } else if (op.action === 'forget' && index >= 0) {
      items.splice(index, 1)
      changed = true
    }
  }
  if (changed) file.save(items)
  if (op.action === 'forget') forgotten(op.source.convId)
  return items.map(item => ({ source: sourceOf(rows.get(item.msgId)!), createdAt: item.createdAt }))
}
