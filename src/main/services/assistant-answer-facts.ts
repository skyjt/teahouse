import { messageIntent } from './assistant-intent'
import { groundedRecap } from './assistant-writing'

function compact(value: string): string {
  return value.normalize('NFKC').replace(/[ \t]+/g, ' ').replace(/(?<!\d) | (?!\d)/g, '').replace(/[。.!;\n]+$/, '')
}

const boundary = /[,。!;\n]/
const change = /^(.*?)(改交给|改交到|改为|改到|改成|换到|换成|调整到|调整为)(.+)$/
const historical = /原定|原来|原先|之前|此前|曾经|旧址/
const time = /\d:\d\d|周[一二三四五六日]|今天|明天|后天/
const place = /[\p{L}\d](?:楼|部|栋|座|区)\d{2,5}/u
const uncertain = /如果|假如|要是|建议|考虑|打算|计划|拟|听说|希望|应该|还是|待定|待确认|准备|可能|预计|暂定|[?吗呢]|(?:通过|批准)后/

// 只取明确改动的那一项。不能随意拆句，否则「不能上线，周五确认排期」也可能被拿来证明「周五上线」。
function changedDetail(answer: string, clauses: string[]): boolean | undefined {
  if (clauses.length !== 2) return
  const index = clauses.findIndex(c => change.test(c))
  if (index < 0) return
  const other = clauses[1 - index]
  const fixed = /^(.*?)((?:时间|日期|地点|场地|地址)不变)$/.exec(other)
  if (!fixed && !/^(?:原来|原先|之前|此前|旧).+(?:不再(?:接收|受理|使用|收取)|作废)$/.test(other)) return
  if (clauses.some(c => uncertain.test(c))) return false

  const current = clauses[index]
  const [, subject, action, target] = change.exec(current)!
  const room = /^[\p{L}-]{0,16}(?:楼|部|层|栋|处|座|区|室)(\d{2,5})室?$/u.exec(target)
  const verb = action.startsWith('改交') ? /^(?:改?交[到给])?$/ : /^(?:(?:最后|最终|现在)?(?:约在|定在|在|改[为到成]|换[到成]|是))?$/
  return answer.split(boundary).every(part => {
    if (part === other || part === fixed?.[2]) return true
    if (!groundedRecap(part, current)) return false
    if (room && part === room[1]) return true
    if (!part.endsWith(target)) return false
    const prefix = part.slice(0, -target.length)
    return ['', subject, fixed?.[1] ?? ''].some(topic => prefix.startsWith(topic) && verb.test(prefix.slice(topic.length)))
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

export function supportedClaim(claim: string, source: string, sender?: string): boolean {
  const grounded = groundedRecap(claim, source)
  const answer = compact(claim)
  const original = compact(source)
  if (!answer || !original) return false
  if (grounded && answer === original) return true

  const clauses = original.split(boundary)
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
