import { messageIntent } from './assistant-intent'

// 模型输出只作为候选。这里核对可以从文字直接判断的事实，不以关键词推断用户本人的意图。
function normalized(text: string): string {
  return text.normalize('NFKC').replace(/−|负(?=\s*\d)/g, '-').replace(/星期|礼拜/g, '周')
    .replace(/明早/g, '明天早上').replace(/明晚/g, '明天晚上')
}

const periods = /今天|明天|昨天|后天|(?:上|下|本|这)?周[一二三四五六日天]|上周|下周|本周|上午|中午|下午|晚上|早上|凌晨|今晚|今早/
const clock = /\d{1,2}:\d{2}|(?:[零〇一二两三四五六七八九十\d])(?:点|时|号|月|日|年)/
const amount = /(?:[+-][ \t]*)?\d+(?:[.:]\d+)*(?:[ \t]*(?:[%‰]|[万亿千百]?(?:美元|欧元|港元|元)|[万亿千百]|[KMGT]i?B\b|份|小时|分钟|秒|天|个月|个|台|人|件|次|点半?|时|年|月|日|号|倍|折))?/
const chinese = /[零〇一二两三四五六七八九十百千万亿]{1,16}(?:点半?|小时|分钟|秒|天|个月|份|台|人|件|次|元|月|日|号|倍|折)/
const facts = new RegExp([periods, amount, chinese].map(pattern => pattern.source).join('|'), 'g')

function figures(text: string): string[] {
  // 日期、时段、数值和单位按原顺序核对。「上午 9 点、下午 3 点」不能组合成「下午 9 点」。
  return text.match(facts)?.map(s => s.replace(/[ \t]/g, '')) ?? []
}

function negations(text: string): number {
  return text.match(/不|没|未|别|否|无法|禁止|严禁|勿|\b(?:no|not|never|cannot)\b|n['’]t\b/gi)?.length ?? 0
}

function directions(text: string): string[] {
  return [...text.matchAll(/(?:\d|点半?|时|号|日|午|晚|周[一二三四五六日天])\s*(?:之|以)?([前后])/g)].map(m => m[1])
}

function owners(text: string): string[] {
  return [...text.matchAll(/(?:^|[，,。！!；;\n]|由)\s*([\u3400-\u9fffA-Za-z·]{1,8}?)\s*(?:来)?(?:负责|接手|跟进)/g)]
    .map(m => m[1].replace(/^.*由/, ''))
}

function qualifications(text: string) {
  // 即使没有具体期限，仍要防止「能确认，不能提交」被对调为「不能确认，可以提交」。
  const actions = text.split(/[,。!?;\n]|但是?|然而|却/).filter(c => negations(c))
    .flatMap(c => c.match(/确认|核实|发送|发得?出|提交|交付|上线|发布|通过|完成|取消|答复|回复/g) ?? [])
    .map(action => action.replace('核实', '确认').replace(/发得?出/, '发送').replace('答复', '回复'))
  const tentative = text.match(/预计|暂定|可能|也许|大概|争取|尽量|或许|不一定|不确定/g)?.length ?? 0
  return [negations(text), actions, tentative]
}

function timedActions(text: string): string[] {
  return text.split(/[，,。！？!?；;\n]/).filter(c => periods.test(c) || clock.test(c)).map(c => {
    const action = /答复|回复|回信|准信|给.{0,3}(?:消息|答复|回音)|反馈/.test(c) ? 'reply'
      : /交付|提交|交稿|发得?出|发给|发送|上交/.test(c) ? 'deliver' : ''
    return negations(c) + '/' + action
  })
}

function draftMarkers(value: string): string {
  const text = normalized(value)
  return JSON.stringify([figures(text), directions(text), owners(text), qualifications(text), timedActions(text)])
}

export function preservesDraft(original: string, candidate: string): boolean {
  return draftMarkers(original) === draftMarkers(candidate)
}

// 对明显的完成声明和保证，保留已有依据的表述。不要替用户发明进度、时限或已办事项。
export function groundedReply(text: string, own: string[]): boolean {
  if (own.some(message => message.trim() === text)) return true
  const value = normalized(text).replace(/[ \t]/g, '')
  const promise = /(?:^|[,。!])我?(?:保证|一定|肯定|确保)(?!不|没|无法)|(?:发|交|完成|提交).{0,8}没问题/
  const newPlan = /我会(?:尽快|马上|立刻|立即|按时|按期)(?:联调|上线|发布|交付|提交|发送|完成)/
  if (promise.test(value) || newPlan.test(value)) return false
  const finished = /(?:已(?:经)?|刚刚?)(?:把.{0,12})?(?:发[出了过完给到送]|交[了付]|提交|做完|处理|核对|确认|完成|搞定)|(?:发(?:给?[你您])?|交|做|处理|核对|确认)完了|发给?[你您]了/
  const delivery = /发(?!现|票|生|展)|交付|提交|交稿|完成|接手|负责|搞定/
  return value.split(/[,。!;\n]+/).every(clause => {
    if (/[?吗呢]$/.test(clause)) return true
    const intent = messageIntent(clause, true, 'suggestion')
    if (finished.test(clause) || intent === 'done') return false
    // 「我先确认交付时间」只有确认动作，「我明天交付」才是交付承诺。
    if (intent !== 'promised' || !delivery.test(clause)) return true
    return /^(?:我(?:这边)?)?(?:先|再|来|会)?(?:核对|确认|检查|核实)(?:一下|下)?.{0,12}(?:时间|要求|情况|版本|进度)$/.test(clause)
  })
}

function inOrder(required: string[], available: string[]): boolean {
  let pos = 0
  for (const word of available) {
    if (required[pos] === word) pos++
  }
  return pos === required.length
}

export function groundedRecap(text: string, source: string): boolean {
  const candidate = normalized(text)
  const original = normalized(source)
  return inOrder(figures(candidate), figures(original)) && inOrder(directions(candidate), directions(original)) &&
    inOrder(owners(candidate), owners(original)) && inOrder(timedActions(candidate), timedActions(original)) &&
    JSON.stringify(qualifications(candidate)) === JSON.stringify(qualifications(original))
}
