import type { Evidence } from './assistant-context'
import { sourceTopic, topicConflicts } from './assistant-source-validity'

// 只给开放式聊天问题补充办公用语。这些词用于找原话，不能代替原话成为回答依据。
// 含义较宽的词须先确认语境，例如「发布新闻」不应该召回部署通知。
const concepts: { words: string[]; when?: RegExp }[] = [
  { words: ['联调', '接口对接', '联合调试', '接口联测'] },
  { words: ['用印', '盖章', '公章', '盖好章'] },
  { words: ['门禁卡', '门卡', '出入卡', '通行卡'] },
  { words: ['运单号', '快递单号', '物流单号', '快递编号'] },
  { words: ['提货码', '取货码', '取件码'] },
  { words: ['硒鼓', '墨盒', '碳粉', '缺墨', '没墨'], when: /打印机|复印机|硒鼓|墨盒/ },
  { words: ['年休假', '年假', '带薪休假'] },
  { words: ['出差', '差旅'] },
  { words: ['报销', '报账', '费用报支'] },
  { words: ['发票', '票据', '行程单', '车票'], when: /报销|财务|差旅|出差|行程单/ },
  { words: ['补签', '漏打卡', '忘打卡', '忘了打卡', '出勤异常', '考勤异常'] },
  { words: ['周例会', '周会', '每周例会'] },
  { words: ['生产环境', '线上环境', '正式环境'] },
  { words: ['测试环境', '测试服'] },
  { words: ['上线', '发布', '发版', '部署'], when: /项目|版本|系统|上线|发版|部署|正式发布|生产|测试服|环境/ },
  { words: ['合同', '协议'], when: /用印|盖章|公章|签字|签署|法务|审查|审核/ },
  { words: ['审核', '审查'], when: /合同|协议|法务/ },
  { words: ['入职', '新员工', '新同事'] }
]
const filler = /^(?:几点|哪里|哪儿|怎么|同事|群里|群聊|私聊|私信|要找|找谁|是谁|是否|时候|什么|时间|定在|约在|通知|说的|里的|在哪|了吗|哪位|需要|安排|现在|地方|我发|我给|给我|发给|发的|说了)$/

// 区分进楼、登录、消费刷卡。只提到访客时，不推断问的是哪种权限。
const entry = ['门禁', '进楼', '入楼', '进大楼', '进办公楼', '进入大楼', '入园权限', '通行权限', '出入权限']
const guests = ['访客', '来宾', '外来人员', '来访人员', '外部人员', '外协人员']
const mentions = (body: string, words: string[]) => words.some(word => body.includes(word))
function visitorLogin(text: string): boolean {
  return /访客|外部|外来|外协/.test(text) && /登录|账号|账户|权限|开通/.test(text) && !mentions(text, entry)
}

export function retrievalHints(question: string, query = question) {
  const text = question.slice(0, 240).normalize('NFKC').toLowerCase()
  const keywords = query.slice(0, 240).normalize('NFKC').toLowerCase()
  const scope = sourceTopic(text)
  const groups = concepts.filter(({ words, when }) =>
    (!when || when.test(text)) && words.some(word => text.includes(word)))
  const login = visitorLogin(text)
  const access = mentions(text, entry)
  const guest = access && mentions(text, guests)
  const aliases = [...new Set([
    ...(guest ? guests : []), ...(access ? entry : []), ...groups.flatMap(g => g.words)
  ])].filter(word => !keywords.includes(word)).slice(0, 16)
  function rank(row: Evidence): number {
    const body = row.text.normalize('NFKC').toLowerCase()
    // 同一概念只计一次，避免长词拆出的重复字对压过另一个概念。
    let count = groups.filter(g => mentions(body, g.words)).length
    if (scope.environment || scope.project) {
      const topic = sourceTopic(body)
      if (topicConflicts(scope, topic)) return -1
      if (scope.environment && topic.environment === scope.environment) count++
      if (scope.project && topic.project) count++
    }
    // 访客和账号权限同时命中才加分，单独的车辆登记或内部密码通知不加分。
    if (login && visitorLogin(body)) count++
    if (access && mentions(body, entry) && (!guest || mentions(body, guests))) count++
    return count
  }
  return { aliases, rank, scope }
}

export function literalScore(source: Evidence | string, terms: string[], open: boolean): number {
  // 群名含“验收”不代表该群的每一条消息都和验收会有关。开放问题只认正文或发言人。
  const body = (typeof source === 'string' ? source : open ? source.text + ' ' + source.sender :
    [source.text, source.sender, source.conversation].join(' ')).toLowerCase()
  return terms.reduce((score, term) =>
    score + ((!open || !filler.test(term)) && body.includes(term) ? term.length : 0), 0)
}

export function hasTopic(terms: string[]): boolean {
  return terms.some(term => !filler.test(term))
}

// 只按用户原话收窄范围。模型给的几个检索词可能只剩文件名，也可能只是一次换词。
export function searchLimits(question: string) {
  const privateChat = /私聊|私信|单聊|小窗|私下|direct messages?|private (?:chats?|messages?)/i.test(question)
  const group = /群聊|群里|群中|群消息|群内|讨论组|\bgroup\b/i.test(question)
  const kind = group === privateChat ? undefined : group ? 'group' : 'single'
  // 去掉已识别的渠道状语，让「我在群聊里发出」和「我发出」使用相同的主语判断。
  // 不跳过任意文字，避免将「我在群里看到小李发了」误判为本人发出。
  const action = question.replace(/(?:在|通过|用|从)(?:茶话间|内网通|飞秋|飞鸽(?:传书)?|群聊|群|私聊|单聊|小窗|讨论组|[\p{L}\d_-]{1,16}群)(?:的?(?:群聊|私聊))?[里中内上]?/gu, '')
  const outgoing = /(?<!给|向)(?:我|本人)(?:今[天日]|昨[天日]|前天|之前|刚才|上次|曾经|自己|当时|最近|已经?|一共|总共|曾|亲自|还|也|都|有没有)*(?:[发传寄](?:过|给|了|的|出|送)|[给向].{1,20}?[发传寄])|\bi (?:have )?sent\b/i.test(action)
  const incoming = /收到|收过|来信|给我[发传寄]|[发传寄]给我|\b(?:received|sent (?:to )?me)\b/i.test(question)
  const both = /收发|互发|往来|双方|发出.{0,10}收到|收到.{0,10}发出/.test(question)
  const mine = both || outgoing === incoming ? undefined : outgoing
  return { kind, mine }
}

// 没有字面线索时，给向量服务的候选仍有固定上限。相同通知只入选最近一条，
// 分段取样让稍早的讨论也有机会入选，不按重复次数给某个话题加权。
export function semanticSample(rows: Evidence[], limit: number): Evidence[] {
  const seen = new Set<string>()
  const items = rows.filter(row => {
    const key = row.text.trim()
    if (row.kind !== 'text' || key.length < 4 || seen.has(key)) return false
    seen.add(key)
    return true
  })
  if (items.length <= limit) return items
  return Array.from({ length: limit }, (_, index) => items[Math.round(index * (items.length - 1) / (limit - 1))])
}
