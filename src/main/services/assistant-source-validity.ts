import type { Evidence } from './assistant-context'
import { projects } from './assistant-work'
import { workIntent } from './assistant-work-intent'

const historical = /原定|原先|原来|最初|最早|起初|当时|此前|一开始|(?:改期|更正|取消)前|(?<![一二三四五六七八九十日天号年月周午晚点半时分\d]\s*)之前|\b(?:originally|previously)\b/i
const current = /现在|目前|最新|最后|最终|后来|改到|改成|改为|\b(?:now|latest|current)\b/i
const time = /今天|明天|后天|今[晚早]|明[晚早]|[上下本这]周|(?:周|星期|礼拜)[一二三四五六日天]|上午|下午|晚上|中午|[一二两三四五六七八九十\d](?:点|时|日|号)|\d:\d\d/
const place = /地点|位置|地址|楼|会议室|会场/

// 问「星河的预算」时，不能因为少写了“项目”就采用其他项目的批复金额。
function budgetSubject(body: string): string | undefined {
  const name = /(?:^|[\s,。「“"])([\p{L}\d_-]{2,24}?)[」”"]?的?(?:预算|经费)/u.exec(body)?.[1]
  if (!name || /审批|批复|批准|实际|申请|总共|今年|明年|上次|本次|多少|什么|项目|工程|目前|确认|最新|我们|相关|具体|没有/.test(name)) return
  return name
}

// 只把有明确指向的「正式发布」「测试环境」等当作环境，不能从「测试进度」推断部署环境。
export function sourceTopic(text: string) {
  const value = text.normalize('NFKC').toLowerCase().replace(/([a-z0-9])\s+(?=项目|工程)/g, '$1')
  const production = /(?:生产|正式|线上)(?:环境|发布|上线|部署|服|库|版|账[号户]|权限|系统)|\b(?:production|prod)\b/.test(value)
  const test = /(?:测试|预发布?)(?:环境|发布|上线|部署|服|库|版|账[号户]|权限|系统)|\b(?:test environment|staging)\b/.test(value)
  const body = value.replace(/(?:群里|群聊|聊天记录|同事|提到|通知|说|请问|查一下|关于|原定|更正(?:一下)?)(?:过|了)?的?|(?:生产|正式|线上|测试|预发布?)(?:环境|服)/g, ' ')
  const names = [...new Set(projects(body))]
  // 保留活动前的具体对象，避免把同一个人发的「支付联调」和「库存联调」合在一起。
  const activity = /联调|开会|会议(?!室)|例会|评审|培训|验收|演示|上线|发布会?|面试|开工|复盘|部署|聚餐/.exec(body)
  const prefix = activity && /[\p{L}\d_-]{1,24}$/u.exec(body.slice(0, activity.index).replace(/(?:项目|工程)的?|取消/g, ' '))?.[0]
  return {
    project: names.length ? (names.length === 1 ? names[0] : undefined) : budgetSubject(body),
    environment: production === test ? undefined : production ? 'production' : 'test',
    ambiguous: names.length > 1 || (production && test),
    activity: activity?.[0],
    qualifier: prefix && !time.test(prefix) ? prefix : undefined
  }
}
type Topic = ReturnType<typeof sourceTopic>

export function topicConflicts(a: Topic, b: Topic): boolean {
  function sameProject(name: string, other: string) {
    return name === other || name === other + '项目' || name === other + '工程'
  }
  return !!(a.project && b.project && !sameProject(a.project, b.project) && !sameProject(b.project, a.project)) ||
    !!(a.environment && b.environment && a.environment !== b.environment)
}

// 工作进展只把有新时间的改期当成新安排。这里也要识别没有给出替代日期的「延期」「上一条作废」。
function replaces(row: Evidence, text: string, claim: string): boolean {
  if (row.addressed) return false
  const kind = workIntent(row)
  const aboutTime = time.test(claim) || /几点|哪天|何时|什么时候|时间/.test(claim)
  if (kind === 'cancelled') return true
  if (kind === 'rescheduled') return aboutTime || (place.test(text) && place.test(claim) && !/地点不变/.test(text))
  if (/[?「」“”">]|吗|呢|吧|请|麻烦|帮我|建议|可能|预计|打算|如果|要是|是否|能否|要不要|考虑|暂定|转述|说|没|未|不(?!变)/.test(text)) return false
  if (/(?:取消|撤销|作废|发错)了?(?:[,。.!;]|$)/.test(text)) return true
  if (/(?:改期|延期|推迟|延后)(?:了)?(?:[,。.!;]|$)/.test(text)) return aboutTime
  if (!/更正|改为|改成|改到|改至|调整为/.test(text)) return false
  if (place.test(text) && !time.test(text)) return place.test(claim)
  return !time.test(text) || aboutTime
}

type Thread = { topic: Topic; messages: Evidence[] }

function sameAuthor(a: Evidence, b: Evidence): boolean {
  return a.mine === b.mine && (a.mine || (!!a.authorId && a.authorId === b.authorId))
}

function related(thread: Thread, row: Evidence, subject: Topic, text: string): boolean {
  const previous = thread.messages.at(-1)!
  const before = thread.topic
  if (previous.convId !== row.convId || before.ambiguous || subject.ambiguous || topicConflicts(before, subject)) return false
  if (before.activity && subject.activity && before.activity !== subject.activity) return false
  if (before.qualifier && subject.qualifier && before.qualifier !== subject.qualifier) return false
  if (row.replyTo) return thread.messages.some(m => m.msgId === row.replyTo)
  if (!sameAuthor(thread.messages[0], row) || Math.abs(row.ts - previous.ts) > 24 * 60 * 60_000) return false
  if (subject.project && subject.project !== before.project) return false
  if (subject.activity && subject.activity !== before.activity) return false
  if (subject.project || subject.activity) return true
  // 检索结果可能不连续。省略事项的短更正只认同一人紧接着发的下一条。
  if (!sameAuthor(previous, row) || row.seq !== previous.seq + 1 || Math.abs(row.ts - previous.ts) >= 15 * 60_000) return false
  const correction = text.replace(/^更正(?:一下)?[,:]?\s*(?:时间[是为:]?\s*)?/, '')
  return correction.search(time) === 0 ||
    /^(?:(?:上一?条|这条|刚才的?)(?:消息)?|(?:时间|地点)?(?:改到|改为|改成)|已?(?:取消|作废|撤销|改期|延期))/.test(correction)
}

/** 只筛本次答复可用的依据。旧编号仍可用于回顾原安排，合并编号则交给调用方用剩余原话复核事实。 */
export function applicableSources(question: string, claim: string, cited: Evidence[], rows: Evidence[]): Evidence[] {
  const asked = sourceTopic(question), stated = sourceTopic(claim)
  if (topicConflicts(asked, stated)) return []
  const facts = claim.normalize('NFKC')
  const history = historical.test(facts) || (historical.test(question.normalize('NFKC')) && !current.test(question + claim))
  const threads: Thread[] = []
  const stale = new Set<string>()
  const scopes = new Map<string, Topic>()
  for (const row of rows) {
    const text = (row.directText ?? row.text).normalize('NFKC').trim()
    const subject = sourceTopic(text)
    scopes.set(row.msgId, subject)
    if (row.kind !== 'text' || row.truncated || row.orphanReply || /@/.test(text)) continue
    const changed = !history && replaces(row, text, facts)
    const matches = row.replyTo || changed ? threads.filter(t => related(t, row, subject, text)) : []
    if (matches.length !== 1) {
      threads.push({ topic: subject, messages: [row] })
      continue
    }
    const thread = matches[0]
    // 明确回复中的「改到周五」沿用原话的项目和环境，不能给另一个项目作证。
    subject.project ??= thread.topic.project
    subject.environment ??= thread.topic.environment
    subject.activity ??= thread.topic.activity
    subject.qualifier ??= thread.topic.qualifier
    thread.topic = subject
    if (changed) for (const prior of thread.messages) stale.add(prior.msgId)
    thread.messages.push(row)
  }
  return cited.filter(row => {
    const scope = scopes.get(row.msgId)
    return scope && !stale.has(row.msgId) && !topicConflicts(scope, asked) && !topicConflicts(scope, stated)
  })
}
