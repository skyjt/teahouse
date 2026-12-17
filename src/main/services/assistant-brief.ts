import { setImmediate } from 'node:timers/promises'
import { tr } from '../../i18n'
import type { AssistantAnswer, AssistantBriefItem, AssistantSource, AssistantTodo, AssistantWorkEvent } from '../../shared/assistant'
import type { AssistantTodoFile } from '../store/assistant-references'
import { briefDayLimit, type AssistantContext, type Evidence } from './assistant-context'
import { briefCandidates, findBriefLinks, type BriefModels } from './assistant-brief-links'
import { conversationProgress } from './assistant-progress'
import { briefTodos } from './assistant-todos'
import { groupWork } from './assistant-work'
import { awaitsFeedback, workIntent } from './assistant-work-intent'

type Day = 'today' | 'yesterday'
const itemLimit = 18

export function briefDates(now: number) {
  const date = new Date(now)
  const today = date.setHours(0, 0, 0, 0)
  const start = date.setDate(date.getDate() - 1)
  return { start, today, now }
}

export function linkedWork(rows: Evidence[], saved: { has(id: string): boolean }, gapAt?: number) {
  // 每天取到的是连续的最近一段。今天早段超出预算时，不能把今天读到的第一句接到昨天末尾。
  const links = new Map<string, string>()
  const adjacent = (a: Evidence, b: Evidence) => gapAt === undefined || (a.ts < gapAt) === (b.ts < gapAt)
  for (const { history } of conversationProgress(rows, adjacent)) {
    for (const update of history.slice(1)) {
      if (!update.replyTo) links.set(update.msgId, history[0].msgId)
    }
  }
  const roots: Evidence[] = [], related: Evidence[] = []
  for (const original of rows) {
    if (original.truncated || original.orphanReply) continue
    const parent = links.get(original.msgId)
    const row = parent ? { ...original, replyTo: parent } : original
    // 只把明确涉及本人的事项作为起点。群里其他人的排期、提交、接手本身不产生个人任务。
    const personal = row.mine || row.convId.startsWith('single:') || row.directText !== undefined
    const intent = personal ? workIntent(row) : undefined
    const seed = saved.has(row.msgId) || row.addressed || intent === 'promised' ||
      (intent === 'submitted' && row.mine) || (intent === 'pending' && !row.mine)
    if (seed) roots.push(row)
    else if (row.replyTo || /项目|工程/.test(row.text)) related.push(row)
  }
  return groupWork(roots, related)
}

function classify(
  events: AssistantWorkEvent[], saved: AssistantTodo | undefined, day: Day, today: number
): AssistantBriefItem | undefined {
  if (saved && saved.status !== 'pending') return
  // 后续的「收到」只解除待答，不能覆盖已经答应、已经交付或转交的记录。
  let end = events.length - 1
  while (end > 0 && events[end].kind === 'acknowledged' && events[end - 1].kind !== 'waiting') end--
  const last = events[end]
  const origin = saved?.source ?? events[0].source
  if (day === 'yesterday' && events[0].source.ts >= today) return
  const item = (kind: AssistantBriefItem['kind']): AssistantBriefItem =>
    last.source.msgId === origin.msgId ? { kind, source: origin } : { kind, source: origin, latest: last }

  switch (last.kind) {
    case 'waiting': return item('reply')
    case 'promised': return item('promise')
    case 'pending': return item('waiting')
    case 'returned':
    case 'conflict': return item('review')
    case 'submitted':
      if (awaitsFeedback(last.source.text)) return item('waiting')
      // 只有明确说正在等审批才提醒跟进，单独的“已发”仅作为沟通进展。
      break
    case 'acknowledged':
      if (saved) return item('todo')
      break
    case 'done':
    case 'taken':
    case 'cancelled':
      break
    default:
      if (saved) return item('todo')
      if (events.some(e => e.kind === 'promised' || e.kind === 'waiting')) return item('review')
      return
  }
  // 聊天里有结果，个人清单仍由用户决定。昨天的盘点把今天才有结果的事单列。
  if (saved) return item('review')
  if (day === 'yesterday' && last.source.ts >= today && last.source.msgId !== origin.msgId) return item('updated')
}

export function briefItems(
  day: Day, dates: ReturnType<typeof briefDates>, rows: Evidence[], todos: AssistantTodo[], todayPartial: boolean,
  occupied?: Set<string>
): AssistantBriefItem[] {
  const saved = new Map(todos.map(todo => [todo.source.msgId, todo]))
  // 今天引用回复了一个更早的手动待办时，以原待办为准。新承诺和书签只能占一行。
  for (const task of todos) {
    const latest = task.latest
    if (latest && latest.ts >= dates.start && latest.ts <= dates.now && !saved.has(latest.msgId)) {
      saved.set(latest.msgId, task)
    }
  }
  const results: AssistantBriefItem[] = []
  const used = new Set<string>()
  for (const { events } of linkedWork(rows, saved, todayPartial ? dates.today : undefined)) {
    let manual: AssistantTodo | undefined
    for (const event of events) {
      const task = saved.get(event.source.msgId)
      if (task && (!manual || task.updatedAt >= manual.updatedAt)) manual = task
      if (task) used.add(task.source.msgId)
      used.add(event.source.msgId)
    }
    const item = classify(events, manual, day, dates.today)
    if (item) results.push(item)
    // 已归属的后续、人工清单和独立事项不能被模型借作另一件事的进展。
    if (occupied && (manual || item || events.length > 1)) {
      for (const event of events) occupied.add(event.source.msgId)
    }
  }

  // 老待办、超出当日文字预算的手动记录仍按本人选择展示。它们不会自动变成新承诺。
  for (const todo of todos) {
    const { source, latest, work, progress } = todo
    if (used.has(source.msgId) || todo.status !== 'pending' || (day === 'yesterday' &&
      (source.ts < dates.start || source.ts >= dates.today))) continue
    const events: AssistantWorkEvent[] = [{ source, kind: 'topic' }]
    if (latest && latest.ts <= dates.now && latest.msgId !== source.msgId) {
      events.push({ source: latest, kind: work?.events.at(-1)?.kind ?? progress ?? 'topic' })
    }
    const item = classify(events, todo, day, dates.today)
    if (item) results.push(item)
  }
  const lastTime = (item: AssistantBriefItem) => (item.latest ?? item).source.ts
  return results.sort((a, b) => Number(a.kind === 'updated') - Number(b.kind === 'updated') ||
    lastTime(b) - lastTime(a) || b.source.seq - a.source.seq)
}

export async function briefAnswer(
  day: Day, context: AssistantContext, convId: string | undefined, excluded: Set<string>,
  file: AssistantTodoFile | undefined, signal: AbortSignal, conversations: Set<string>, models?: BriefModels
): Promise<AssistantAnswer> {
  const dates = briefDates(Date.now())
  const first = new Date(dates.today)
  const earlier = models && day === 'today' ? first.setDate(first.getDate() - 6) : undefined
  const rows: Evidence[] = []
  const old: Evidence[] = []
  let todayPartial = false, yesterdayPartial = false, olderPartial = false
  for (const page of context.briefPages(convId, [...excluded], dates.start, dates.today, dates.now, earlier)) {
    // 在让出事件循环前登记刚读取的会话，撤回或删除可以使整轮查找失效。
    for (const row of page.rows) conversations.add(row.convId)
    if (rows.length || old.length) {
      await setImmediate()
      if (signal.aborted) throw new Error('cancelled')
    }
    if (page.rows[0].ts < dates.start) {
      old.push(...page.rows)
      olderPartial ||= page.partial
      continue
    }
    rows.push(...page.rows)
    if (page.partial) {
      if (page.rows[0].ts >= dates.today) todayPartial = true
      else yesterdayPartial = true
    }
  }
  let todos: AssistantTodo[] | undefined
  if (file) {
    try {
      todos = briefTodos(file, context, excluded, convId, dates.start, dates.now, day === 'today', earlier)
    } catch {
      // 本机清单损坏时仍可核对聊天，但不声称已经检查了用户手动处理的结果。
    }
  }
  const occupied = new Set<string>()
  const items = briefItems(day, dates, rows, todos ?? [], todayPartial, occupied)
  let lookup: AssistantAnswer['briefLookup']
  let search: AssistantAnswer['search'] = 'local'
  if (models) {
    try {
      if (!todos) throw new Error('storage')
      const pool = [...rows, ...old]
      const listed = new Set(items.map(item => item.source.msgId))
      const hidden = old.length && items.length < itemLimit ? briefItems(day, dates, pool, todos, todayPartial, occupied)
        .filter(item => item.source.ts < dates.start && !listed.has(item.source.msgId)) : []
      for (const task of todos) {
        // 手动待办可能来自分页范围之外的会话，核对期间删除或撤回原话也要取消本轮。
        conversations.add(task.source.convId)
        occupied.add(task.source.msgId)
        if (task.latest) occupied.add(task.latest.msgId)
      }
      const candidates = briefCandidates([...items.slice(0, itemLimit), ...hidden], pool, occupied)
      const checked = await findBriefLinks(candidates, models, selected => {
        if (signal.aborted) throw new Error('cancelled')
        context.assertCurrent(selected)
      })
      search = checked.search
      // 旧事项只有找到可核对的后续才加入简报，已列出的个人事项保持原分组。
      for (const item of hidden) {
        if (items.length < itemLimit && checked.links.has(item.source.msgId)) items.push({ ...item, kind: 'review' })
      }
      for (const item of items) {
        const possible = checked.links.get(item.source.msgId)
        if (possible) item.possible = possible
      }
      lookup = items.some(item => item.possible) ? 'checked' : 'empty'
    } catch (error) {
      if (signal.aborted || (error instanceof Error && ['stale', 'cancelled'].includes(error.message))) throw error
      lookup = 'fallback'
    }
  }
  const active = items.filter(item => item.kind !== 'updated').length
  const brief = items.slice(0, itemLimit)
  const sources = new Map<string, AssistantSource>()
  for (const item of brief) {
    sources.set(item.source.msgId, item.source)
    if (item.latest) sources.set(item.latest.source.msgId, item.latest.source)
    if (item.possible) sources.set(item.possible.msgId, item.possible)
  }
  const overview = day === 'yesterday'
    ? active ? tr('昨天的事项中，还有 {0} 件值得跟进。', { 0: active }) : tr('在查到的昨天记录里，暂时没有待跟进的事项。')
    : active ? tr('今天有 {0} 件事值得跟进。', { 0: active }) : tr('在已查范围内，今天暂时没有待跟进的事项。')
  const notes = [overview]
  if (lookup === 'empty') notes.push(tr('没有找到能对应上的新进展。'))
  if (lookup === 'fallback') notes.push(tr('暂时无法核对后续，已保留本机简报。'))
  if (olderPartial) notes.push(tr('更早五天只核对了最近 {0} 条文字。', { 0: briefDayLimit }))
  if (items.length > brief.length) notes.push(tr('先列出 {0} 条，可缩小到单个会话查看。', { 0: brief.length }))
  if (todayPartial || yesterdayPartial) {
    const range = todayPartial && yesterdayPartial ? tr('两天各') : todayPartial ? tr('今天') : tr('昨天')
    notes.push(tr('{0}只核对最近 {1} 条文字，可能有遗漏。', { 0: range, 1: briefDayLimit }))
  }
  if (!todos) notes.push(tr('个人待办暂时不可用，仅核对了聊天。'))
  return { text: notes.join(' '), brief, briefDay: day, briefLookup: lookup, search,
    sources: [...sources.values()], points: [], suggestions: [] }
}
