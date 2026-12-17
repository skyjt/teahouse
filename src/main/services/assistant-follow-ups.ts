import type { AssistantFollowUp, AssistantSource, AssistantTodo, AssistantWorkEvent } from '../../shared/assistant'
import { linkedWork } from './assistant-brief'
import type { Evidence } from './assistant-context'
import { awaitsFeedback, workIntent } from './assistant-work-intent'

const hour = 60 * 60_000
const approval = /审批|审核|批准/

function approvalResult(events: AssistantWorkEvent[], messages: Map<string, Evidence>, now: number): AssistantFollowUp | undefined {
  const { kind, source } = events[events.length - 1]
  const row = messages.get(source.msgId)!
  if (row.mine || now - row.ts > 48 * hour || (kind !== 'done' && kind !== 'returned')) return
  // 同一事项可能经历退回、补交、再审批。只从最近一次明确等待算起，转交或取消后不沿用旧申请。
  let index = events.length - 2
  while (index >= 0 && events[index].kind === 'acknowledged') index--
  const waiting = events[index]
  if (!waiting || (waiting.kind !== 'pending' && waiting.kind !== 'submitted')) return
  const origin = waiting.source
  const original = messages.get(origin.msgId)!
  if (!original.mine && !original.convId.startsWith('single:') && original.directText === undefined) return
  const clauses = (original.directText ?? original.text).split(/[，,。.!！;；\n]+/)
  if (origin.ts > source.ts || !clauses.some(text => approval.test(text) && awaitsFeedback(text))) return
  // 无引用时须已被归到唯一的同名项目；直接引用原申请才允许省略「审批」。
  if (row.replyTo && row.replyTo !== origin.msgId) return
  const text = (row.directText ?? row.text).normalize('NFKC').trim().replace(/\s/g, '')
  const passed = /(?:审批|审核)(?:已经?)?通过|已(?:经)?(?:获批|批准)/.test(text)
  const returned = /(?:审批|审核)(?:已(?:经)?|被)?(?:退回|驳回)/.test(text)
  if (/撤销|作废|取消|未通过|没有?通过|未获批/.test(text) || (passed && returned)) return
  if (kind === 'done') {
    if (passed || (row.replyTo && /^已(?:经)?通过了?[。.!]?$/.test(text))) return { kind: 'approved', source, origin }
  } else if (returned || (row.replyTo && /^(?:申请|材料|资料)?(?:已(?:经)?|被)?(?:退回|驳回)/.test(text))) {
    return { kind: 'returned', source, origin }
  }
}

// 自由回答（例如「三楼会议室」）未必能识别进展。已有可能的答复时宁可不主动再催。
function answered(rows: Evidence[], source: AssistantSource): boolean {
  return rows.some(row => row.mine && row.convId === source.convId && row.seq > source.seq &&
    (!row.replyTo || row.replyTo === source.msgId))
}

function repeatKey(row: Evidence): string {
  return JSON.stringify([row.convId, row.authorId, row.mine, row.replyTo, (row.directText ?? row.text).trim()])
}

/** 仅根据当前会话的近期原话提示，不推断交期，不更改清单。 */
export function followUps(rows: Evidence[], todos: AssistantTodo[], now: number): AssistantFollowUp[] {
  const today = new Date(now).setHours(0, 0, 0, 0)
  const messages = new Map(rows.map(row => [row.msgId, row]))
  const saved = new Map(todos.map(todo => [todo.source.msgId, todo]))
  for (const todo of todos) {
    if (todo.latest && !saved.has(todo.latest.msgId)) saved.set(todo.latest.msgId, todo)
  }

  // 简报已有「已提交，等审批」和对方告知的等待。本人直接说「我还在等审批」也可作为查证起点。
  const seeds = new Set(saved.keys())
  const latest = new Map<string, number>()
  const quiet = new Map<string, number>()
  for (const row of rows) {
    if (row.mine && approval.test(row.text) && workIntent(row) === 'pending') seeds.add(row.msgId)
    // 私聊中隔了很久才说「已完成」「我来接手」不能直接结案，也不要再主动催促可能已处理的事。
    if (row.convId.startsWith('single:') && !row.replyTo && !row.orphanReply &&
        /^(?:我|我这边)?(?:已(?:经)?)?(?:完成|搞定|提交|处理完|发出|来接手|接手|来负责|取消|撤销|不用跟|不用管)了?[。.!！]?$/.test(row.text.trim())) {
      const state = workIntent(row)
      if (state === 'taken' || state === 'cancelled' || (row.mine && (state === 'done' || state === 'submitted'))) {
        quiet.set(row.convId, Math.max(row.seq, quiet.get(row.convId) ?? 0))
      }
    }
    // 同一人复发同一问题或承诺只看末条，收起或记为待办后不应再翻出旧版本。
    if (row.addressed || row.mine) {
      const key = repeatKey(row)
      latest.set(key, Math.max(row.seq, latest.get(key) ?? 0))
    }
  }
  const results: AssistantFollowUp[] = []
  for (const { events } of linkedWork(rows, seeds)) {
    const { kind, source } = events[events.length - 1]
    const row = messages.get(source.msgId)!
    if (source.ts > now || row.truncated || row.orphanReply || row.kind !== 'text') continue
    const manual = events.map(event => saved.get(event.source.msgId)).filter(task => !!task)
    if (manual.some(task => task.status !== 'pending')) continue
    const text = (row.directText ?? row.text).trim().replace(/^[，,：:\s]+/, '')
    if (/[@＠]/.test(text)) continue
    if (kind === 'waiting' || kind === 'promised') {
      if (latest.get(repeatKey(row)) !== source.seq || (quiet.get(row.convId) ?? 0) > source.seq) continue
    }
    if (kind === 'waiting') {
      if (manual.length || !row.addressed || row.mine || now - row.ts < hour / 2 || answered(rows, source)) continue
      if (/^(?:在吗|在不在|你好|有空吗|方便吗|忙吗|可以吗|好吗|收到吗|收到没)?[？?。.！!\s]*$/.test(text)) continue
      results.push({ kind: 'reply', source })
    } else if (kind === 'promised') {
      if (manual.length || !row.mine || (row.ts >= today && now - row.ts < 2 * hour)) continue
      const origin = events.find(event => event.kind === 'waiting')?.source
      if (!origin && /^(?:我来|交给我|我来接手|我负责|我来发|我来处理)吧?[。.!！]?$/.test(text)) continue
      results.push(origin ? { kind: 'promise', source, origin } : { kind: 'promise', source })
    } else {
      const result = approvalResult(events, messages, now)
      if (result && !answered(rows, source)) results.push(result)
    }
  }
  return results.sort((a, b) => b.source.ts - a.source.ts || b.source.seq - a.source.seq)
}
