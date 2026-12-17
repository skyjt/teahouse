import { tr } from '../../i18n'
import type { AssistantTool } from './assistant-transport'
import type { InboxEntry } from './assistant-context'

const channels = ['all', 'tea', 'nwt', 'ipmsg'] as const
const kinds = ['image', 'file', 'text'] as const
export interface InboxQuery {
  start: number
  end: number
  source: typeof channels[number]
  sender?: string
  kind?: typeof kinds[number]
  keyword?: string
  contacts: boolean
  scope?: 'direct' | 'group'
  direction?: 'received' | 'sent'
  unread?: boolean
  unreadTotal?: boolean
  breakdown?: 'people' | 'top'
}

export const historyTimeFields = {
  start: { type: 'string', description: '起点（含），本地 YYYY-MM-DD 或 YYYY-MM-DDTHH:mm' },
  end: { type: 'string', description: '终点（不含），同格式。整天用次日零点，每次最多31天。' }
}

export const inboxTool: AssistantTool = {
  name: 'inbox_stats',
  description: '本机精确统计私聊或群聊、收到或发出、未读、附件和字面命中。不同筛选分次调用，可比较。姓名仅在本机展示，不返回正文。',
  parameters: {
    type: 'object', additionalProperties: false, required: ['start', 'end'],
    properties: {
      ...historyTimeFields,
      source: { type: 'string', enum: channels, description: '默认 all。tea 茶话间，nwt 内网通，ipmsg 飞鸽/飞秋。' },
      scope: { type: 'string', enum: ['direct', 'group'], description: 'direct 私聊（默认）；group 群聊。' },
      direction: { type: 'string', enum: ['received', 'sent'], description: 'received 收到（默认）；sent 本人发出。' },
      unread: { type: 'boolean', description: '只统计尚未阅读的来信，默认 false。' },
      unreadTotal: { type: 'boolean', description: '用户只问当前全部未读、没有限定日期时为 true，忽略时间区间。' },
      breakdown: { type: 'string', enum: ['people', 'top'], description: 'people 统计联系人数；top 按消息数量显示第一名，含并列。' },
      sender: { type: 'string', description: '收到时是发件人，发出时是接收人或群。只用用户给的全名或备注，不猜代词。' },
      kind: { type: 'string', enum: kinds, description: '可选，省略即所有消息类型。' },
      keyword: { type: 'string', description: '可选，仅用户指定要匹配的原文字面子串或文件名。' },
      contacts: { type: 'boolean', description: '需要展示发件人时设为 true，省略则只展示计数。' }
    }
  }
}

// 只接受本地民用时间，拒绝 Date 默认允许的月末溢出、时区后缀和不存在的时刻。
function parseTime(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d)?$/.test(value)) throw new Error('parameters')
  const local = value.length === 10 ? value + 'T00:00' : value.replace(' ', 'T')
  const ts = Date.parse(local)
  if (!Number.isFinite(ts) || stamp(ts) !== local) throw new Error('parameters')
  return ts
}

export function stamp(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

export function historyRange(args: Record<string, unknown>): [number, number] {
  const start = parseTime(args.start), end = parseTime(args.end)
  const limit = new Date(start)
  limit.setDate(limit.getDate() + 31)
  if (start >= end || end > limit.getTime()) throw new Error('parameters')
  return [start, end]
}

export function parseInbox(args: Record<string, unknown>, userText: string): InboxQuery {
  const [start, end] = historyRange(args)
  const { source = 'all', kind, contacts = false, scope = 'direct', direction = 'received',
    unread = false, unreadTotal = false, breakdown } = args
  const channel = channels.find(item => item === source)
  const type = kinds.find(item => item === kind)
  if (!channel || (kind !== undefined && !type) || typeof contacts !== 'boolean' ||
      (scope !== 'direct' && scope !== 'group') || (direction !== 'received' && direction !== 'sent') ||
      typeof unread !== 'boolean' || typeof unreadTotal !== 'boolean' || (unreadTotal && !unread) ||
      (unread && direction === 'sent') || (breakdown !== undefined && breakdown !== 'people' && breakdown !== 'top')) {
    throw new Error('parameters')
  }
  // 限制兼容记录的探测条件。不能照搬聊天片段或模型猜出的姓名、口令等进行逐字试探。
  const literal = (v: unknown) => {
    if (v === undefined) return
    if (typeof v !== 'string' || !v.trim() || v.length > 100 || /[\x00-\x1f]/.test(v) ||
        !userText.toLowerCase().includes(v.trim().toLowerCase())) throw new Error('parameters')
    return v.trim()
  }
  return { start, end, source: channel, contacts, scope, direction, unread, unreadTotal, breakdown,
    kind: type, keyword: literal(args.keyword), sender: literal(args.sender) }
}

function channelName(channel: InboxEntry['channel']): string {
  return channel === 'tea' ? tr('茶话间') : channel === 'native' ? tr('内网通') : tr('飞鸽/飞秋互通')
}

function interval(start: number, end: number): string {
  const a = stamp(start), b = stamp(end)
  if (a.endsWith('T00:00') && b.endsWith('T00:00') && a.slice(0, 10) === stamp(end - 1).slice(0, 10)) {
    const day = a.slice(0, 10)
    const now = new Date()
    if (day === stamp(now.getTime()).slice(0, 10)) return tr('今天')
    now.setDate(now.getDate() - 1)
    if (day === stamp(now.getTime()).slice(0, 10)) return tr('昨天')
    return day
  }
  return tr('{0} 至 {1}', { 0: a.replace('T', ' '), 1: b.replace('T', ' ') })
}

// 只有计数和筛选范围能离开本机。分组时用本机身份，不能把跨渠道同名合成同一人。
export function inboxReport(query: InboxQuery, entries: InboxEntry[], scoped: boolean) {
  const counts = { tea: 0, nwt: 0, ipmsg: 0 }
  const people = new Map<string, InboxEntry>()
  const conversations = new Set<string>()
  for (const [index, row] of entries.entries()) {
    counts[row.channel === 'native' ? 'nwt' : row.channel] += row.count
    const id = row.channel + ':' + (row.id || index)
    conversations.add(row.groupId ? row.channel + ':' + row.groupId : id)
    const existing = people.get(id)
    if (existing) existing.count += row.count
    else people.set(id, { ...row })
  }
  const total = counts.tea + counts.nwt + counts.ipmsg
  const source = scoped ? 'tea' : query.source
  const channels = source === 'all' ? counts : { [source]: counts[source] }
  const kind = query.kind === 'image' ? tr('图片') : query.kind === 'file' ? tr('文件') : query.kind && tr('文字')
  const filters = [query.sender, kind, query.keyword && '「' + query.keyword + '」'].filter(Boolean)
  const day = query.unreadTotal ? tr('当前') : interval(query.start, query.end)
  const isGroup = query.scope === 'group'
  const type = isGroup ? tr('群聊消息') : tr('私聊消息')
  const args = { 0: day, 1: total, 2: type }
  const lines = [query.unread ? tr('{0}有 {1} 条未读{2}。', args)
    : query.direction === 'sent' ? tr('{0}发出 {1} 条{2}。', args)
    : isGroup ? tr('{0}收到 {1} 条群聊消息。', args)
    : total ? tr('{0}收到 {1} 条私聊消息。', args)
    : tr('本机可查的记录里，{0}暂无收到的私聊消息。', { 0: day })]
  if (filters.length) lines.unshift(tr('筛选条件 · {0}', { 0: filters.join(' · ') }))
  const summary = Array.from(people.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  const byGroup = isGroup && (query.direction === 'sent' || !!query.unreadTotal)
  if (query.breakdown === 'people') {
    lines.push(byGroup ? tr('共 {0} 个群聊。', { 0: people.size }) :
      tr('共 {0} 位联系人，按渠道和账号区分。', { 0: people.size }))
  }
  if (!scoped) {
    lines.push(Object.entries(channels).filter(([key, count]) => key !== 'ipmsg' || count || source === 'ipmsg')
      .map(([key, count]) => tr('{0} {1} 条', {
        0: channelName(key === 'tea' || key === 'ipmsg' ? key : 'native'), 1: count
      })).join(' · '))
  }
  if (query.contacts || query.breakdown || (query.sender && people.size > 1)) {
    const winners = query.breakdown === 'top' ? summary.filter(row => row.count === summary[0].count) : undefined
    const display = winners ?? summary
    if (winners?.length) lines.push(winners.length > 1 ? tr('并列最多') : tr('消息最多'))
    const labels = new Map<string, number>()
    for (const row of summary) {
      const key = row.channel + ':' + row.name
      labels.set(key, (labels.get(key) ?? 0) + 1)
    }
    const limit = 12
    for (const entry of display.slice(0, limit)) {
      const name = entry.name.replace(/\s+/g, ' ').trim() || tr('未命名联系人')
      const channel = channelName(entry.channel)
      const label = labels.get(entry.channel + ':' + entry.name)! > 1
        ? tr('{0} · 会话 {1}', { 0: channel, 1: summary.indexOf(entry) + 1 }) : channel
      lines.push(tr('{0}（{1}）{2} 条', { 0: name, 1: label, 2: entry.count }))
    }
    if (display.length > limit) lines.push(tr('另有 {0} 个会话，已计入总数。', { 0: display.length - limit }))
  }
  return {
    query, text: lines.join('\n'),
    result: { total, channels, conversations: conversations.size, accounts: people.size, complete: true,
      scope: query.scope ?? 'direct', direction: query.direction ?? 'received', unread: !!query.unread,
      range: query.unreadTotal ? 'all' : [stamp(query.start), stamp(query.end)] }
  }
}

export type InboxReport = ReturnType<typeof inboxReport>

function comparison(a: string, b: string, delta: number) {
  if (!delta) return tr('{0}和{1}的消息数相同。', { 0: a, 1: b })
  return tr('{0}比{1}多 {2} 条。', { 0: delta > 0 ? a : b, 1: delta > 0 ? b : a, 2: Math.abs(delta) })
}

// 只在筛选条件可比时算差值。不同群、不同类型和重叠区间不能合计成新的总量。
export function summarizeInbox(reports: InboxReport[], question: string) {
  const [a, b] = reports
  if (!a) return ''
  const lines = reports.map(r => r.text)
  const name = (key: string) => channelName(key === 'tea' ? 'tea' : key === 'nwt' ? 'native' : 'ipmsg')
  const compare = /比较|对比|相比|比.{0,18}[多少增减]|[多少增减]了?几条|哪个多|相差|差多少|difference|compare|more|fewer/i.test(question)
  if (reports.length === 2 && !compare && /一共|总计|总共|合计|加起来|in total/i.test(question)) {
    const q = a.query, r = b.query
    if (q.start === r.start && q.end === r.end && q.sender === r.sender && q.keyword === r.keyword &&
        q.kind === r.kind && q.unread === r.unread && q.unreadTotal === r.unreadTotal && q.direction === r.direction &&
        q.source === r.source && q.scope !== r.scope) {
      lines.unshift(tr('群聊与私聊合计 {0} 条。', { 0: a.result.total + b.result.total }))
    }
  }
  if (compare && reports.length === 2) {
    const q = a.query, r = b.query
    if (q.kind === r.kind && q.scope === r.scope && q.sender === r.sender && q.keyword === r.keyword &&
        q.direction === r.direction && q.unread === r.unread && !q.unreadTotal && !r.unreadTotal) {
      const diff = a.result.total - b.result.total
      if (q.source === r.source && (q.end <= r.start || r.end <= q.start)) {
        lines.unshift(comparison(interval(q.start, q.end), interval(r.start, r.end), diff))
      } else if (q.start === r.start && q.end === r.end && q.source !== r.source && q.source !== 'all' && r.source !== 'all') {
        lines.unshift(comparison(name(q.source), name(r.source), diff))
      }
    }
  } else if (compare && reports.length === 1 && a.query.source === 'all') {
    const keys = Object.keys(a.result.channels).filter(key =>
      (key === 'tea' ? /茶话间/i : key === 'nwt' ? /内网通/i : /飞鸽|飞秋/i).test(question))
    if (keys.length === 2) {
      const values = a.result.channels as Record<string, number>
      lines.unshift(comparison(name(keys[0]), name(keys[1]), values[keys[0]] - values[keys[1]]))
    }
  }
  return lines.join('\n\n')
}
