import type { AssistantRequest } from '../../shared/assistant'
import { historyRange, type InboxQuery } from './assistant-inbox'
import { searchLimits } from './assistant-retrieval'
import { extractSource, singleDay } from './assistant-query-state'

// 约束用户明确指定的范围。检索词、工具次序、是否补查仍由模型决定。
export function queryScope(req: AssistantRequest) {
  const q = req.text!
  const { mine, kind } = searchLimits(q)
  const bothScopes = /群.{0,16}(?:私聊|私信|单聊)|(?:私聊|私信|单聊).{0,16}群/.test(q)
  const bothWays = /收发|互发|往来|双方|发出.{0,10}收到|收到.{0,10}发出/.test(q)
  const unread = /未读|(?:还|尚)?没(?:有)?(?:看|读)|\bunread\b/i.test(q)
  const dateSpecified = /昨天|今天|前天|昨[晚日]|今[早日天晚]|(?:上|下|本|这)?周|小时|分钟|过去|最近|[零〇一二三四五六七八九十\d](?:天|月|日|点|时|号|年)|\d\d:\d\d|\d{4}-\d\d-\d\d|\btoday|yesterday\b/i.test(q)
  const stats = /几[条份封个张位人]|多少(?:条|份|张|消息|人|位|封)|数量|总数|统计|多了|[最更]多|未读|各几|条数|\b(?:how many|count|unread)\b/i.test(q)
  const who = /哪[几些一]?(?:位|个人|人)|谁(?!收到的?.{0,6}多)|发件人|按人|\bwho\b/i.test(q)
  const multi = /再单|另[外查]|再(?:查|看)/.test(q)
  const source = multi ? undefined : extractSource(q) ?? (/分渠道|各渠道/.test(q) ? 'all' : undefined)
  const compat = source === 'nwt' || source === 'ipmsg'
  const needsBody = /原文|原话|说了?什么|多少钱|金额|具体内容|内容是什么|什么意思|全文|说的啥|写了什么|\b(?:quote|verbatim|what did)\b/i.test(q)
  const file = /[“「"《]([^”」"》\n]{1,95}\.[a-z0-9]{2,8})[”」"》]/i.exec(q)?.[1]
  const fileOnly = !!file && /附件|文件/.test(q) && !/提[及到]|说过/.test(q)
  const breakdown = /最多|并列|\bmost\b/i.test(q) ? 'top' : /多少(?:个|位)?(?:不同的?)?(?:人|联系人)|几(?:个|位)(?:不同的?)?(?:人|联系人)|几人|人数|how many people/i.test(q) ? 'people' : undefined
  const day = /昨晚|今早|今晚|前晚|跨天|从.+(?:到|至).*(?:昨天|今天|前天)/.test(q) ? undefined : singleDay(q)
  return {
    source, compat, needsBody, file, fileOnly, stats, who, day,
    scope: bothScopes ? undefined : kind === 'group' || (!kind && req.convId?.startsWith('group:'))
      ? 'group' as const : 'direct' as const,
    direction: bothWays ? undefined : mine ? 'sent' as const : mine === false || /谁发|谁给|收到|来信/.test(q)
      ? 'received' as const : undefined,
    unread, dateSpecified, breakdown: breakdown as InboxQuery['breakdown']
  }
}

// 显式单日是上界。允许“今天上午”这样的子区间，不让“今天”被工具误写为昨天。
// 跨午夜和比较多个日期时不自动截为第一天。
export function scopedRange(args: Record<string, unknown>, day?: [number, number]): [number, number] | undefined {
  if (args.start === undefined && args.end === undefined) return day
  return constrainRange(historyRange(args), day)
}

function constrainRange(requested: [number, number], day?: [number, number]): [number, number] {
  if (!day) return requested
  const from = Math.max(day[0], requested[0]), to = Math.min(day[1], requested[1])
  return from < to ? [from, to] : day
}

export function restrictStats(query: InboxQuery, scope: ReturnType<typeof queryScope>): InboxQuery {
  if (scope.day) {
    const [start, end] = constrainRange([query.start, query.end], scope.day)
    query.start = start
    query.end = end
  }
  if (scope.source) query.source = scope.source
  if (scope.scope) query.scope = scope.scope
  if (scope.direction) query.direction = scope.direction
  if (scope.unread) query.unread = true
  if (query.unread && query.direction === 'sent') throw new Error('parameters')
  query.unreadTotal = !!query.unread && !scope.dateSpecified && (scope.unread || !!query.unreadTotal)
  if (scope.fileOnly) {
    query.keyword = scope.file
    query.kind = 'file'
  }
  if (scope.who) query.contacts = true
  if (scope.breakdown) query.breakdown = scope.breakdown
  else if (query.breakdown === 'top' && !scope.who) query.breakdown = undefined
  return query
}
