import { messageIntent } from './assistant-intent'
import { groundedRecap } from './assistant-writing'

function compact(value: string): string {
  return value.normalize('NFKC').replace(/[ \t]+/g, ' ').replace(/(?<!\d) | (?!\d)/g, '').replace(/[。.!;\n]+$/, '')
}

const boundary = /[,。!;\n]/
const change = /^(.*?)(改交给|改交到|改为|改到|改成|换到|换成|调整到|调整为)(.+)$/
const historical = /原定|原来|原先|之前|此前|曾经|旧址/
const time = /\d:\d\d|\d日|周[一二三四五六日]|今天|明天|后天/
const place = /[\p{L}\d](?:楼|部|栋|座|区)\d{2,5}/u
const uncertain = /如果|假如|要是|建议|考虑|打算|计划|拟|听说|希望|应该|还是|待定|待确认|准备|可能|预计|暂定|[?吗呢]|(?:通过|批准)后/
const fixedDetail = /^(.*?)((?:时间|日期|地点|场地|地址)不变)$/
const restated = /^(?:还是|依旧是|仍然?是)(.+)$/

// 只取明确改动的那一项。不能随意拆句，否则「不能上线，周五确认排期」也可能被拿来证明「周五上线」。
function changedDetail(answer: string, clauses: string[]): boolean | undefined {
  // 「时间改到…，地点不变，仍是…」可分两次引用。只承认明确重述的同一地点或时间。
  const detail = clauses.length === 3 && fixedDetail.test(clauses[1]) ? restated.exec(clauses[2])?.[1] : undefined
  if (detail) clauses = clauses.slice(0, 2)
  if (clauses.length !== 2) return
  const index = clauses.findIndex(c => change.test(c))
  if (index < 0) return
  const other = clauses[1 - index]
  const fixed = fixedDetail.exec(other)
  if (!fixed && !/^(?:原来|原先|之前|此前|旧).+(?:不再(?:接收|受理|使用|收取)|作废)$/.test(other)) return
  if (clauses.some(c => uncertain.test(c)) || (detail && uncertain.test(detail))) return false

  const current = clauses[index]
  const [, subject, action, target] = change.exec(current)!
  const room = /^[\p{L}-]{0,16}(?:楼|部|层|栋|处|座|区|室)(\d{2,5})室?$/u.exec(target)
  const schedule = /^((?:(?:[上下本这]?周[一二三四五六日])|(?:(?:\d+年)?\d+月\d+日))?\d{1,2}:\d{2})([\p{L}]{1,8})$/u.exec(target)
  const verb = action.startsWith('改交') ? /^(?:改?交[到给])?$/ : /^(?:(?:最后|最终|现在)?(?:约在|定[在为]|在|改[为到成]|调整[到为]|换[到成]|是))?$/
  return answer.split(boundary).every(part => {
    const unchanged = part.replace(/(?:没有?|未)(?:改|变)动?$/, '不变')
    if (unchanged === other || unchanged === fixed?.[2]) return true
    if (detail && (restated.exec(part)?.[1] ?? part) === detail) return true
    if (!groundedRecap(part, current)) return false
    if (room && part === room[1]) return true
    const topics = ['', subject, fixed?.[1] ?? '']
    function matches(value: string, labels: string[]) {
      if (!part.endsWith(value)) return false
      const prefix = part.slice(0, -value.length)
      return labels.some(label => prefix.startsWith(label) && verb.test(prefix.slice(label.length)))
    }
    if (matches(target, topics)) return true
    // 「调整到周五 16:00 发布」和「发布时间调整为周五 16:00」必须是同一动作。
    if (!schedule) return false
    const [, when, activity] = schedule
    return matches(when, topics.flatMap(t => [t, t + '时间', t + activity, t + activity + '时间']))
  })
}

// 「我来发」里的我只指这条消息的发言人。重复的免除说明必须是同一动作、同一对象。
function reportedHandoff(answer: string, source: string, sender?: string): boolean | undefined {
  const parts = /^[^,]{0,20}我来(发|发送|提交|打印|核对|处理|跟进),([^,]{1,16}?)不用(?:再)?\1了?$/.exec(source)
  if (!parts || messageIntent(source, false) !== 'taken') return
  const [, action, who] = parts
  const owner = sender && compact(sender)
  return answer.split(boundary).every(part => {
    if (owner && part.startsWith(owner) && /^(?:已经?)?接手了?$/.test(part.slice(owner.length))) return true
    const release = part.replace(/^(?:并)?(?:明确)?说[“"](.+)[”"]$/, '$1').replace('不用再', '不用').replace(/了$/, '')
    return release === '不用' + action || release === who + '不用' + action
  })
}

// 这些结论仅靠时间、数字和否定词的数量无法核实，原话中还要有相应的明确表述。
const decisions = [
  /取消|撤销|作废/, /照常|如期|正常召开/, /接手|接管/,
  /获批|已经?批准|批了|通过了?(?:审批|审核)|(?:审批|审核|申请)(?:已经?)?(?:通过|成功)|已经?通过了?$/,
  /(?:能|可(?:以)?|已经?)(?:正常)?登录|登录成功/
]

function identifiers(text: string): string[] {
  return text.match(/[a-z0-9]+(?:[-_][a-z0-9]+)*/gi)?.filter(id => /\d/.test(id)) ?? []
}

export function supportedClaim(claim: string, source: string, sender?: string): boolean {
  const grounded = groundedRecap(claim, source)
  const answer = compact(claim)
  const original = compact(source)
  if (!answer || !original) return false
  if (grounded && answer === original) return true

  const clauses = original.split(boundary)
  // 编号按完整标识核对，不能仅凭数字相同就把前缀不同的单号、提货码当成同一个。
  const ids = identifiers(claim.normalize('NFKC'))
  const available = identifiers(source.normalize('NFKC'))
  if (ids.some(id => !available.includes(id))) return false
  // 附上逐字原话不应重复消耗同一数字。只剥离与来源完全相同的引文，转述仍需独立通过。
  const quote = /^([^“「"]+):[“「"]([^”」"]+)[”」"]$/.exec(answer)
  if (quote && compact(quote[2]) === original && identifiers(quote[1]).length) {
    return supportedClaim(quote[1], source, sender)
  }
  // 独立的提醒不是对前一句编号的否定。涉及改号、取消、其他数值或未确定的编号仍按整条核对。
  if (!grounded && clauses.length === 2 && /^(?:请)?(?:别|不要|勿)(?:忘|记错|弄错)/.test(clauses[1]) &&
      !/改|换|作废|撤销|无效/.test(clauses[1]) && groundedRecap('别', clauses[1]) &&
      !uncertain.test(clauses[0]) && /[号码][是为:]?[a-z0-9_-]+$/i.test(clauses[0]) &&
      ids.length === 1 && available.length === 1 && ids[0] === available[0]) {
    return supportedClaim(claim, clauses[0], sender)
  }
  const specific = changedDetail(answer, clauses) ?? reportedHandoff(answer, original, sender)
  if (specific !== undefined) return specific

  // 「不开了」可以复述明确取消的会议，但不能把“可能取消”或“没有取消”变成定论。
  if (answer.startsWith('不开了,') && messageIntent(original, false) === 'cancelled') {
    const cancelled = (v: string) => v.replace(/(会(?:议)?)(?:已经?)?取消了?/, '$1取消')
    return /会(?:议)?取消/.test(cancelled(original)) && cancelled(answer.replace(/^不开了,/, '')) === cancelled(original)
  }
  if (!grounded) return false
  const revision = change.exec(original)
  let effective = original
  if (revision && !historical.test(answer) && (historical.test(revision[1]) ||
      [time, place].some(pattern => pattern.test(revision[1]) && pattern.test(revision[3])))) {
    effective = revision[3]
    if (!groundedRecap(answer, effective)) return false
  }
  const room = place.exec(answer)
  if (room && !effective.includes(room[0])) return false
  return answer.split(boundary).every(part => {
    if (/保证|承诺|答应|确保|一定|肯定|我会|我来/.test(part) && !original.includes(part)) return false
    return decisions.every(pattern => !pattern.test(part) ||
      clauses.some(c => pattern.test(c) && !uncertain.test(c) && groundedRecap(part, c)))
  })
}
