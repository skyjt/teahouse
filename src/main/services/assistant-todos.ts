import { fingerprint, matches } from './assistant-references'
import { isSourceRef, type AssistantTodo, type AssistantTodoRef, type AssistantTodoRequest } from '../../shared/assistant'
import { AssistantTodoFile, type TodoRecord } from '../store/assistant-references'
import type { AssistantContext, Evidence } from './assistant-context'
import { conversationProgress, sourceOf } from './assistant-progress'
import { todoWorkThreads } from './assistant-work'

function request(raw: unknown): AssistantTodoRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('parameters')
  const op = raw as AssistantTodoRequest
  if (op.action === 'list') return { action: 'list' }
  if (!['add', 'pending', 'done', 'cancelled'].includes(op.action) || !isSourceRef(op.source)) throw new Error('parameters')
  const { convId, msgId, seq, ts } = op.source
  return { action: op.action, source: { convId, msgId, seq, ts } }
}

/** 只有本人的显式操作会改清单状态。沟通进展在展示时从仍然可见的原话重新计算。 */
export function personalTodos(
  raw: unknown, file: AssistantTodoFile, context: AssistantContext, excluded: Set<string>
): AssistantTodo[] {
  const op = request(raw)
  if (op.action !== 'list' && excluded.has(op.source.convId)) throw new Error('excluded')
  const saved = file.read()
  const refs: AssistantTodoRef[] = saved.filter(item => !excluded.has(item.convId))
  if (op.action !== 'list' && !refs.some(r => r.msgId === op.source.msgId)) refs.push(op.source)
  const sources = new Map(context.referenceSources(refs).map(row => [row.msgId, row]))
  const items = saved.filter(item => {
    const source = sources.get(item.msgId)
    return matches(source, item) && fingerprint(source) === item.fingerprint
  })
  let dirty = items.length !== saved.length
  if (op.action !== 'list') {
    const source = sources.get(op.source.msgId)
    const existing = items.find(item => item.msgId === op.source.msgId)
    if (!matches(source, op.source) || (!existing && saved.some(item => item.msgId === op.source.msgId))) {
      if (dirty) file.save(items)
      throw new Error('stale')
    }
    if (op.action === 'add') {
      if (!existing) {
        items.unshift({ ...op.source, status: 'pending', updatedAt: Date.now(), fingerprint: fingerprint(source) })
        dirty = true
      }
    } else {
      if (!existing) throw new Error('stale')
      if (existing.status !== op.action) {
        existing.status = op.action
        existing.updatedAt = Date.now()
        dirty = true
      }
    }
  }
  if (dirty) file.save(items)
  return todoDetails(items, sources, context)
}

/** 简报只读取指定范围的已验证引用，不触发清单清理，也不能因限定会话而移除其他聊天的记录。 */
export function briefTodos(
  file: AssistantTodoFile, context: AssistantContext, excluded: Set<string>, convId: string | undefined,
  start: number, now: number, includeOlder: boolean, lookupStart = start
): AssistantTodo[] {
  const refs = file.read().filter(item => (!convId || item.convId === convId) && !excluded.has(item.convId) &&
    item.ts <= now && (item.ts >= lookupStart || (includeOlder && item.status === 'pending')))
  const sources = new Map(context.referenceSources(refs).map(row => [row.msgId, row]))
  const verified = refs.filter(item => {
    const source = sources.get(item.msgId)
    return matches(source, item) && fingerprint(source) === item.fingerprint
  })
  // 近期进展用完整的两天窗口核对。更早的手动待办沿用待办页的跨日追踪。
  const older = todoDetails(verified.filter(item => item.ts < start && item.status === 'pending'), sources, context)
  const recent = verified.filter(item => item.ts >= start || item.status !== 'pending').map(item => ({
    status: item.status, updatedAt: item.updatedAt, source: sourceOf(sources.get(item.msgId)!)
  }))
  return [...recent, ...older]
}

function todoDetails(items: TodoRecord[], sources: Map<string, Evidence>, context: AssistantContext): AssistantTodo[] {
  const result = new Map<string, AssistantTodo>()
  for (const { msgId, status, updatedAt } of items) {
    result.set(msgId, { source: sourceOf(sources.get(msgId)!), status, updatedAt })
  }
  for (const { anchors, window } of context.todoWindows(items.map(item => sources.get(item.msgId)!))) {
    for (const thread of conversationProgress(window)) {
      for (const event of thread.history) {
        const todo = result.get(event.msgId)
        if (!todo) continue
        todo.progress = thread.progress
        if (thread.source.msgId !== event.msgId) todo.latest = sourceOf(thread.source)
      }
    }
    for (const thread of todoWorkThreads(context, anchors, window)) {
      const todo = result.get(thread.events[0].source.msgId)!
      const last = thread.events.at(-1)!
      if (todo.latest && todo.latest.seq > last.source.seq) continue
      todo.work = thread
      todo.latest = last.source
      todo.progress = last.kind === 'acknowledged' || last.kind === 'promised' || last.kind === 'taken' ||
        last.kind === 'cancelled' || last.kind === 'done' || last.kind === 'waiting' ? last.kind : undefined
    }
  }
  return [...result.values()].sort((a, b) => b.updatedAt - a.updatedAt)
}
