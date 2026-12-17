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
}

export const historyTimeFields = {
  start: { type: 'string', description: '起点（含），本地 YYYY-MM-DD 或 YYYY-MM-DDTHH:mm' },
  end: { type: 'string', description: '终点（不含），同格式。整天用次日零点，每次最多31天。' }
}

export const inboxTool: AssistantTool = {
  name: 'inbox_stats',
  description: '按本机时间完整核对收到的私聊，含历史、已读、图文和附件，不含群聊或本人发出。可分段比较。返回各渠道计数，联系人明细仅本机展示。不提供原文。',
  parameters: {
    type: 'object', additionalProperties: false, required: ['start', 'end'],
    properties: {
      ...historyTimeFields,
      source: { type: 'string', enum: channels, description: '默认 all。tea 茶话间，nwt 内网通，ipmsg 飞鸽/飞秋。' },
      sender: { type: 'string', description: '可选，用户指定的完整姓名或备注。不要猜测代词。' },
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
  const { source = 'all', kind, contacts = false } = args
  const channel = channels.find(item => item === source)
  const type = kinds.find(item => item === kind)
  if (!channel || (kind !== undefined && !type) || typeof contacts !== 'boolean') {
    throw new Error('parameters')
  }
  // 限制兼容记录的探测条件。不能照搬聊天片段或模型猜出的姓名、口令等进行逐字试探。
  const literal = (v: unknown) => {
    if (v === undefined) return
    if (typeof v !== 'string' || !v.trim() || v.length > 100 || /[\x00-\x1f]/.test(v) ||
        !userText.toLowerCase().includes(v.trim().toLowerCase())) throw new Error('parameters')
    return v.trim()
  }
  return { start, end, source: channel, contacts, kind: type, keyword: literal(args.keyword), sender: literal(args.sender) }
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

// 模型拿到按渠道聚合的数字，用于决定是否继续查。名单、精确数字由本机直接展示。
export function inboxReport(query: InboxQuery, entries: InboxEntry[], scoped: boolean) {
  const counts = { tea: 0, nwt: 0, ipmsg: 0 }
  for (const row of entries) counts[row.channel === 'native' ? 'nwt' : row.channel] += row.count
  const total = counts.tea + counts.nwt + counts.ipmsg
  const source = scoped ? 'tea' : query.source
  const channels = source === 'all' ? counts : { [source]: counts[source] }
  const kind = query.kind === 'image' ? tr('图片') : query.kind === 'file' ? tr('文件') : query.kind && tr('文字')
  const filters = [query.sender, kind, query.keyword && '「' + query.keyword + '」'].filter(Boolean)
  const day = interval(query.start, query.end)
  const lines = [total ? tr('{0}收到 {1} 条私聊消息。', { 0: day, 1: total })
    : tr('本机可查的记录里，{0}暂无收到的私聊消息。', { 0: day })]
  if (filters.length) lines.unshift(tr('筛选条件 · {0}', { 0: filters.join(' · ') }))
  if (!scoped) {
    lines.push(Object.entries(channels).filter(([key, count]) => key !== 'ipmsg' || count || source === 'ipmsg')
      .map(([key, count]) => tr('{0} {1} 条', {
        0: channelName(key === 'tea' || key === 'ipmsg' ? key : 'native'), 1: count
      })).join(' · '))
  }
  if (query.contacts || (query.sender && entries.length > 1)) {
    const limit = 12
    entries.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    for (const entry of entries.slice(0, limit)) {
      const name = entry.name.replace(/\s+/g, ' ').trim() || tr('未命名联系人')
      lines.push(tr('{0}（{1}）{2} 条', { 0: name, 1: channelName(entry.channel), 2: entry.count }))
    }
    if (entries.length > limit) lines.push(tr('另有 {0} 个会话，已计入总数。', { 0: entries.length - limit }))
  }
  return { result: { total, channels, conversations: entries.length }, text: lines.join('\n') }
}
