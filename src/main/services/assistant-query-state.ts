import { randomBytes } from 'node:crypto'
import type { AssistantAnswer, AssistantRequest } from '../../shared/assistant'
import { needsCitations } from './assistant-citations'
import { localDay } from './assistant-context'
import type { InboxQuery } from './assistant-inbox'

type Range = [number, number]
interface SearchQuery { query: string; range?: Range }
interface Query { inbox?: InboxQuery; search?: SearchQuery; unavailableBody?: true }
export interface QueryTurn extends Query {
  finish(answer: AssistantAnswer, inbox?: InboxQuery, search?: SearchQuery): AssistantAnswer
}

const channel = /茶话间|内网通|飞鸽|飞秋|(?:全部|所有|不限|全)渠道|\b(?:neiwangtong|nwt|ipmsg|all channels)\b/gi

export function extractSource(text: string): InboxQuery['source'] | undefined {
  const sources = new Set<InboxQuery['source']>()
  for (const [name] of text.matchAll(channel)) {
    sources.add(name === '茶话间' ? 'tea' : /内网通|neiwangtong|nwt/i.test(name) ? 'nwt'
      : /飞鸽|飞秋|ipmsg/i.test(name) ? 'ipmsg' : 'all')
  }
  if (sources.size === 1) return [...sources][0]
}

const dayWord = /今天|今日|昨天|昨日|前天|\b(?:today|yesterday)\b|\d{4}-\d\d-\d\d|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]|[上本这]周[一二三四五六日天]/i
const detail = /^(?:(?:那|所以|具体|是|到底)[，, ]*)*(?:在哪[儿里]?|哪[儿里]|地点|时间|几点(?:钟)?|哪天|什么时候|谁(?:发|说)的|谁发给我的|原话|原文|出处|where|when|who (?:said|sent) (?:it|that))(?:开始|结束|上线|发的|说的)?(?:呢|啊|是啥|是什么)?$/i
const body = /^(?:那|所以|具体|请|给我|帮我|查一下|看一下|看看|找下|找一下)*(?:原话|原文|全文|正文|具体内容|内容|金额|价格|(?:具体)?(?:说|写)了?什么|(?:报了?)?多少钱)(?:是多少|是什么|呢|吗|吧)?$/
const kinds = new Map<string, InboxQuery['kind']>([
  ['文件', 'file'], ['附件', 'file'], ['图片', 'image'], ['照片', 'image'], ['文字', 'text'], ['文本', 'text']
])

function clean(text: string): string {
  return text.trim().replace(/[?？。!！.]+$/, '').trim()
}

export function singleDay(text: string): Range | undefined {
  const word = dayWord.exec(text)?.[0]
  if (!word || dayWord.test(text.replace(dayWord, ''))) return
  const relative = localDay(word)
  if (relative) return relative
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  if (word.includes('周')) {
    const weekday = '一二三四五六日'.indexOf(word[2].replace('天', '日'))
    start.setDate(start.getDate() + weekday - (start.getDay() + 6) % 7 - (word.startsWith('上') ? 7 : 0))
  } else {
    const parts = word.match(/\d+/g)!.map(Number)
    const [year, month, day] = parts.length === 3 ? parts : [start.getFullYear(), ...parts]
    start.setFullYear(year, month - 1, day)
    if (start.getMonth() !== month - 1 || start.getDate() !== day) return
  }
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  return [start.getTime(), end.getTime()]
}

// 换日期保留原先单日内的钟点，不能把“昨天 9:15 到 9:30”扩大成今天全天。
function onDay(previous: Range | undefined, day: Range): Range {
  if (!previous) return day
  const [a, b] = previous.map(ts => new Date(ts))
  if (a.toDateString() !== new Date(previous[1] - 1).toDateString()) return day
  const start = new Date(day[0]).setHours(a.getHours(), a.getMinutes())
  const end = a.toDateString() === b.toDateString() ? new Date(day[0]).setHours(b.getHours(), b.getMinutes()) : day[1]
  return start < end ? [start, end] : day
}

// 只认完整的省略问句。新问题即使也在问消息数量，也交给本轮工具独立处理。
function changeInbox(previous: InboxQuery, text: string): InboxQuery | undefined {
  const next = { ...previous }
  if (/^(?:再查一次|再查一下|重新查一下|刷新一下|刷新)$/.test(text)) return next
  const rest = text.replace(/^(?:那(?:么)?|这?其中|里面|再看|只看|改成|换成|(?:what|how) about )[,， ]*/i, '')
  let q = rest.replace(/(?:呢|吗|啊|呀)$/, '')
  const literal = /^(?:(?:包?含|带有|关键词是?)\s*)?[「“"]([^」”"\x00-\x1f]{1,100})[」”"]的?$/.exec(q)?.[1].trim()
  if (literal) return { ...next, keyword: literal }
  const day = singleDay(q)
  if (!day && dayWord.test(q)) return
  const source = extractSource(q)
  // “今天收到几条消息？”自带统计对象和日期，不能带入上一轮的人或渠道。
  if (rest === text && /(?:多少|几)[条个张份件封]?/.test(q) && (day || source || /收到|我发/.test(q))) return
  if (day) {
    const [start, end] = previous.unreadTotal ? day : onDay([previous.start, previous.end], day)
    next.start = start
    next.end = end
    next.unreadTotal = false
    q = q.replace(dayWord, '').trim()
  }
  if (source) {
    next.source = source
    q = q.replace(channel, '').replace(/^(?:上|里|的)/, '').trim()
  }
  q = q.replace(/(?:一共|共)?(?:有|剩)?(?:多少|几)[条个张份件封]?/, '').replace(/的?消息$/, '').replace(/的$/, '')
  if (kinds.has(q)) next.kind = kinds.get(q)
  else if (/^(?:全部|所有|所有类型|全部类型|不限类型)$/.test(q)) next.kind = undefined
  else if (/^(?:所有人|全部人|不限发件人)$/.test(q)) next.sender = undefined
  else if (q === '不限关键词') next.keyword = undefined
  else if (/^(?:谁发|谁发来|谁发给我|都有谁|有哪些人)$/.test(q)) next.contacts = true
  else if (/^(?:私聊|私信|群聊|群里)$/.test(q)) next.scope = q.startsWith('群') ? 'group' : 'direct'
  else if (/^(?:还没读|未读)$/.test(q) && next.direction !== 'sent') next.unread = true
  else if (/^(?:我发|我发出|我发送|我收到|收到)$/.test(q) && !next.unread) next.direction = q.includes('发') ? 'sent' : 'received'
  else if (!q && (day || source)) return next
  else {
    // 只有上一问指定了人，才把“那某某呢”作为换人。不能从上次返回的名单猜人。
    if (!previous.sender || detail.test(text) || body.test(text) || !/(?:呢$|^(?:换成|改成))/.test(text)) return
    const name = q.replace(/(?:给我)?发$/, '')
    if (!/^(?:[\u3400-\u9fff]{2,4}|[a-z][\w.-]{1,24})$/i.test(name) ||
        /^(?:我|你|他|她|这|那|谁|其他|什么)|日期|内容|上午|下午|晚上|明天|后天|[上下本这][周月]|周[一二三四五六日天]|群|消息|未读|文件|图片|渠道/.test(name)) return
    next.sender = name
  }
  return next
}

function change(previous: Query, text: string): Query | undefined {
  if (text.length > 100) return
  const q = clean(text)
  // “原话呢”仍指上次的渠道，不能转去另一个渠道取证。
  const compat = previous.inbox?.source === 'nwt' || previous.inbox?.source === 'ipmsg'
  if ((compat || previous.unavailableBody) && (body.test(q) || (detail.test(q) && !q.includes('谁发')))) {
    return { inbox: previous.inbox, unavailableBody: true }
  }
  if (previous.inbox) {
    const inbox = changeInbox(previous.inbox, q)
    if (inbox) return { inbox }
  }
  const search = previous.search
  if (!search) return
  if (detail.test(q) || body.test(q)) return { search }
  const day = singleDay(q)
  if (day && /^(?:那|(?:what|how) about )?呢?$/i.test(q.replace(dayWord, ''))) {
    return { search: { query: search.query.replace(dayWord, ''), range: onDay(search.range, day) } }
  }
}

// 老窗口仅有三轮文本。只恢复用户明确给出日期、可完整解析的计数问题，忽略助手回答和旧引用。
function historyInbox(text: string, convId?: string): InboxQuery | undefined {
  const day = singleDay(text)
  if (!day || !/消息|信息|私聊|群聊|未读|文件|附件|图片|文字|文本|给我发|发给我/.test(text)) return
  const source = extractSource(text)
  const value = clean(text).replace(dayWord, '')
  const q = source ? value.replace(channel, '').replace(/^(?:上|里)/, '') : value
  const match = /^(?:我?(?:收到[过了]?|有)|([\u3400-\u9fff]{1,4}|[a-z][\w.-]{1,24})(?:给我发[过了]?|发给我[过了]?))?(?:共|一共)?(?:多少|几)[条个张份件封]?(未读)?(私聊|群聊)?(文件|附件|图片|照片|文字|文本)?(?:消息|信息)?$/i.exec(q)
  if (!match) return
  const [, sender, unread, scope, kind] = match
  const group = scope ? scope === '群聊' : convId?.startsWith('group:')
  return { start: day[0], end: day[1], source: source ?? 'all', sender: sender === '谁' ? undefined : sender,
    contacts: sender === '谁', unread: !!unread, scope: group ? 'group' : 'direct', kind: kinds.get(kind) }
}

export function historyQuery(req: AssistantRequest): QueryTurn {
  let prior: Query | undefined
  for (const { role, content } of req.history ?? []) {
    if (role !== 'user') continue
    const follow = prior && change(prior, content)
    if (follow) {
      prior = follow
      continue
    }
    const inbox = historyInbox(content, req.convId)
    prior = undefined
    if (inbox) prior = { inbox }
    else if (!detail.test(clean(content)) && needsCitations({ ...req, text: content })) {
      const source = extractSource(content)
      prior = source === 'nwt' || source === 'ipmsg' ? { unavailableBody: true }
        : { search: { query: content, range: singleDay(content) } }
    }
  }
  return { ...(prior && change(prior, req.text!)), finish: answer => answer }
}

interface Entry extends Query {
  owner: number
  self: string
  convId?: string
  expires: number
  timer: NodeJS.Timeout
}

const lifetime = 10 * 60_000

/** 每个问答线程只在主进程内存中暂存查询条件。重新取证时仍须检查当前范围、排除项和撤回状态。 */
export class AssistantQueryState {
  private readonly entries = new Map<string, Entry>()

  private remove(token: string): void {
    clearTimeout(this.entries.get(token)?.timer)
    this.entries.delete(token)
  }

  clear(owner?: number): void {
    for (const [token, entry] of this.entries) {
      if (owner === undefined || entry.owner === owner) this.remove(token)
    }
  }

  begin(owner: number, self: string, req: AssistantRequest): QueryTurn {
    const { convId, queryToken } = req
    const saved = queryToken && this.entries.get(queryToken)
    const valid = saved && saved.expires > Date.now() && saved.owner === owner && saved.self === self && saved.convId === convId
    const follow = queryToken ? valid && change(saved, req.text!) : historyQuery(req)
    return {
      ...follow,
      finish: (answer, inbox, search) => {
        if (valid && queryToken) this.remove(queryToken)
        if (!self || (!inbox && !search)) return answer
        const token = randomBytes(16).toString('hex')
        const timer = setTimeout(() => this.remove(token), lifetime).unref()
        this.entries.set(token, {
          owner, self, convId, expires: Date.now() + lifetime, timer,
          inbox: inbox && { ...inbox },
          search: search && { query: search.query, range: search.range ?? singleDay(req.text!) }
        })
        if (this.entries.size > 64) this.remove(this.entries.keys().next().value!)
        return { ...answer, queryToken: token }
      }
    }
  }
}
