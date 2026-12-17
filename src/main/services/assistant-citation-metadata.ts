import type { Evidence } from './assistant-context'

const dayWords = /前天|昨天|昨日|今天|今日|明天|明日|后天|[昨今明][早晚]/g
const annotatedDay = new RegExp('(' + dayWords.source + ')(?:[（(]((?:\\d{4}年)?\\d{1,2}月\\d{1,2}日)[）)])?', 'g')
const deliveryChannel = /^(你?)(?:在|通过|用)(茶话间|内网通|飞鸽|飞秋)(?:上|里)?(?=发给|给)/

function dateOf(date: Date, word = ''): string {
  const offset = word === '前天' ? -2 : word.startsWith('昨') ? -1 : word.startsWith('明') ? 1 : word === '后天' ? 2 : 0
  const day = new Date(date)
  day.setDate(day.getDate() + offset)
  return day.getFullYear() + '年' + (day.getMonth() + 1) + '月' + day.getDate() + '日'
}

function period(word: string): string {
  return word.endsWith('早') ? '早上' : word.endsWith('晚') ? '晚上' : ''
}

// 「我接班了，运行正常」中的我只指发送者。日期只可补在这项已完成的动作上。
function reportsSpeaker(before: string, after: string, row: Evidence): boolean {
  const self = /^我([^，,。!?！？\n]{1,20})了[，,。](.+)$/.exec(row.text)
  if (!self || row.mine || !row.sender) return false
  const sameStatement = (s: string) => s.replace(/[。.\s]+$/, '') === self[2].replace(/[。.\s]+$/, '')
  // 「昨天某人交班时说…」和「某人昨天交班时说…」都需逐字匹配动作和后半句。
  const action = before === row.sender ? after : !before && after.startsWith(row.sender) ? after.slice(row.sender.length) : ''
  if (action.startsWith(self[1])) {
    const statement = /^时(?:说过?|表示|提到)[，,：:]?\s*(.+)$/.exec(action.slice(self[1].length))
    if (statement && sameStatement(statement[1])) return true
  }
  const attribution = self[1] + '的是' + row.sender
  if (!after.startsWith(attribution)) return false
  const rest = after.slice(attribution.length).replace(/^[，,。]\s*[他她]?(?:说|表示|提到)/, '')
  return sameStatement(rest)
}

function attribution(before: string, after: string, row: Evidence): boolean | undefined {
  const sender = row.mine ? '你' : row.sender
  const from = after.replace(/^在\s*/, '')
  const group = /^(.{1,40}?群)(?:聊)?(?:里|中|内)(?:说|提到|通知)/.exec(from)?.[1]
  if (group) return row.convId.startsWith('group:') && (row.conversation === group || row.conversation + '群' === group)
  const named = sender && after.startsWith(sender)
  const action = (named ? after.slice(sender.length).trimStart() : after).replace(deliveryChannel, '$1')
  if (!before && row.mine && /^发给.{1,24}?的/.test(after)) return true
  if (/^(?:说|提到|表示)/.test(action) || ((named || before.endsWith(sender)) && /^(?:发[给来]|给.{1,24}?发)/.test(action)) ||
      (action.startsWith('确认时说') && row.text.includes('确认')) || reportsSpeaker(before, after, row)) return true
}

// 转述中的「昨天说」使用发言时间，原话中的「明天开会」则从发言日推算。
// 只换算原话中确实出现的相对日，模型自行给出的日期仍按本机今天核对。
export function datedClaim(claim: string, row: Evidence, now: Date) {
  const sent = new Date(row.ts)
  const source = row.text.replace(dayWords, word => dateOf(sent, word) + period(word))
  const notes = new Set<string>()
  let invalid = false
  let display = '', offset = 0
  const answer = claim.replace(annotatedDay, (raw, word, annotation, at) => {
    display += claim.slice(offset, at)
    offset = at + raw.length
    const after = claim.slice(offset).trimStart()
    const copied = row.text.includes(word)
    const day = dateOf(copied ? sent : now, word)
    // 括号里的日期也必须与原话指向的那一天相符，核验通过后只比较一次日期。
    if (annotation && annotation !== day && annotation !== day.slice(5)) invalid = true
    const report = !period(word) && !copied ? attribution(claim.slice(0, at).trimEnd(), after, row) : undefined
    if (report !== undefined) {
      // 引述日期错误时不能改拿恰好同一天的活动日期作证。
      if (!report || dateOf(now, word) !== dateOf(sent)) invalid = true
      display += raw
      return ''
    }
    if (copied && day !== dateOf(now, word)) {
      const date = day === dateOf(now) ? '今天（' + day.slice(5) + '）' : day
      // 引号内保留原话，日期解释在引号外显示。
      if (/[“「"][^”」"]*$/.test(claim.slice(0, at)) && /^[^“「"]*[”」"]/.test(after)) {
        display += raw
        notes.add('“' + word + '”指' + day + period(word))
      } else display += date + period(word)
    } else display += raw
    return day + period(word)
  })
  if (invalid) return
  // 原话证据只来自茶话间，渠道状语不能绕过接收方核验。
  const delivery = answer.trimStart()
  const channel = deliveryChannel.exec(delivery)?.[2]
  if (channel && (channel !== '茶话间' || !row.mine)) return
  const addressed = delivery.replace(deliveryChannel, '$1')
  const recipient = /^你?发给(.{1,24}?)的/u.exec(addressed)?.[1] ?? /^你给(.{1,24}?)发/.exec(addressed)?.[1]
  if (recipient && (!row.mine || !row.convId.startsWith('single:') || row.conversation !== recipient)) return
  display += claim.slice(offset)
  if (notes.size) display = display.trimEnd() + '（' + [...notes].join('，') + '）'
  return { source, answer, display }
}

// 日期已换算时，只允许省去重复该日期、钟点的尾注，不能省略另一个安排或新结论。
export function repeatsTime(tail: string, corrected: string, now: Date): boolean {
  const value = tail.replace(dayWords, word => dateOf(now, word) + period(word)).replace(/\s/g, '')
  const note = /^[,;。]?(?:也就是|也即|即)(\d{4}年\d{1,2}月\d{1,2}日\d{1,2}:\d\d)(?:,(?:这个|该)?时间(?:已经?)?过了?)?[。.]?$/.exec(value)
  return !!note && corrected.replace(/\s/g, '').includes(note[1])
}

// 文件消息只证明可见文件名和这条消息的收发信息，不能用文件名中的数字为金额、时刻等作证。
export function supportsFile(claim: string, row: Evidence, now: Date): boolean {
  const name = row.text.replace(/^\[文件\]\s*/, '').normalize('NFKC').trim()
  if (!name || row.truncated) return false
  const sent = new Date(row.ts)
  const clock = sent.getHours() + ':' + String(sent.getMinutes()).padStart(2, '0')
  const sender = row.mine ? '你' : row.sender.normalize('NFKC')
  const version = /v\d+(?:\.\d+)*/i.exec(name)
  const found = claim.includes(name)
  let rest = claim.replaceAll(name, '').replace(sender, '')
  if (version) {
    const stem = name.slice(0, version.index).replace(/[-_ ]+$/, '')
    if (stem) rest = rest.replace(stem, '')
    rest = rest.replace(version[0], '')
  }
  if (!found && !claim.includes(sender) && !(version && claim.includes(version[0]))) return false
  rest = rest.replace(dayWords, word => !period(word) && dateOf(now, word) === dateOf(sent) ? '' : word)
    .replace(/(?:\d{4}年)?\d{1,2}月\d{1,2}日/g, date => date === dateOf(sent) || date === dateOf(sent).slice(5) ? '' : date)
    .replace(/\d{1,2}:\d\d/g, time => time === clock ? '' : time)
    .replace(/[\s“”「」《》"(),:。]/g, '')
  if (!row.mine) rest = rest.replace(/发给你|给你发|发来|你收到/g, '')
  else if (row.convId.startsWith('single:') && row.conversation) rest = rest.replace('发给' + row.conversation, '')
  return !rest.replace(/附件|文件名?|版本?|发送|发[了过出]?|是|的|为|即|在|于|由|了/g, '')
}
