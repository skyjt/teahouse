import type { Evidence } from './assistant-context'
import { sourceTopic, topicConflicts } from './assistant-source-validity'

// 只给开放式聊天问题补充办公用语。这些词用于找原话，不能代替原话成为回答依据。
// 含义较宽的词须先确认语境，例如「发布新闻」不应该召回部署通知。
const concepts: { words: string[]; when?: RegExp }[] = [
  { words: ['联调', '接口对接', '联合调试', '接口联测'] },
  { words: ['用印', '盖章', '盖公章', '加盖公章'] },
  { words: ['门禁卡', '门卡', '出入卡', '通行卡'] },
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
const filler = /^(?:几点|哪里|哪儿|怎么|同事|群里|群聊|要找|找谁|是谁|是否|时候|什么|时间|定在|约在|通知|说的|里的|在哪|了吗|哪位|需要|安排|现在|地方)$/

function visitorAccess(text: string): boolean {
  return /访客|外部|外来|外协/.test(text) && /登录|账号|权限|开通/.test(text)
}

export function retrievalHints(question: string) {
  const text = question.slice(0, 240).normalize('NFKC').toLowerCase()
  const scope = sourceTopic(text)
  const groups = concepts.filter(({ words, when }) =>
    (!when || when.test(text)) && words.some(word => text.includes(word)))
  const visitor = visitorAccess(text)
  const aliases = groups.flatMap(g => g.words).filter(word => !text.includes(word)).slice(0, 12)
  function rank(row: Evidence): number {
    const body = row.text.normalize('NFKC').toLowerCase()
    // 同一概念只计一次，避免长词拆出的重复字对压过另一个概念。
    let count = groups.filter(g => g.words.some(word => body.includes(word))).length
    if (scope.environment || scope.project) {
      const topic = sourceTopic(body)
      if (topicConflicts(scope, topic)) return -1
      if (scope.environment && topic.environment === scope.environment) count++
      if (scope.project && topic.project === scope.project) count++
    }
    // 访客和账号权限同时命中才加分，单独的车辆登记或内部密码通知不加分。
    if (visitor && visitorAccess(body)) count++
    return count
  }
  return { aliases, rank }
}

export function literalScore(source: Evidence, terms: string[], open: boolean): number {
  // 群名含“验收”不代表该群的每一条消息都和验收会有关。开放问题只认正文或发言人。
  const body = (open ? [source.text, source.sender] : [source.text, source.sender, source.conversation]).join(' ').toLowerCase()
  return terms.reduce((score, term) =>
    score + ((!open || !filler.test(term)) && body.includes(term) ? term.length : 0), 0)
}
