import { tr } from '../../i18n'
import type { AssistantAnswer, AssistantRequest } from '../../shared/assistant'
import { asksAboutSchedule, assistantTerms, needsHistory, type Evidence } from './assistant-context'
import { sourceOf } from './assistant-progress'
import { applicableSources } from './assistant-source-validity'
import { literalScore, retrievalHints } from './assistant-retrieval'
import { supportedClaim } from './assistant-answer-facts'
import { taskAnswer } from './assistant-tasks'

/** 只约束明确查聊天的请求，普通问答、写作和翻译仍可直接生成。 */
export function needsCitations(req: AssistantRequest): boolean {
  const q = req.text?.trim() ?? ''
  if (!needsHistory(req) || /^(?:请|麻烦|帮我|给我|\s)*(?:写|翻译|改写|润色|拟|生成|解释|什么是|怎么写|write\b|translate\b|draft\b)/i.test(q)) return false
  if (/^(?:请问|请|麻烦|帮我|\s)*(?:怎么|如何|怎样|在哪里|在哪儿|how (?:do|can|to)\b).{0,20}(?:搜索|导出|删除|清空|恢复|设置|备份|同步|迁移|delete|export|back up|restore)/i.test(q)) return false
  const history = /聊天记录|聊天中|群里|群聊|同事(?:说|提到|发(?:给|的|过|了))|谁(?:给我)?(?:发(?!明|现|展)|说|提到|传给|让)|给我发过|发给我|(?:昨天|今天|最近).{0,15}(?:说了|提到|有哪些事|有谁)|(?:发|说|提到)过.{0,12}[吗么？?]/i
  const lookup = /(?:查找|搜索|帮我查|查一下|回顾).{0,30}(?:消息|文件|记录|群|聊天)|who (?:said|sent)|in (?:the|our) (?:group|chat)\b|chat history|(?:my|the|our) (?:chats?|messages?)\b/i
  // 网关可能静默忽略工具。收信事实同样需要证据，具体查哪些工具仍由模型决定。
  const inbox = /私聊|私信|消息|来信|收信|附件|未读|内网通|飞鸽|飞秋|\b(?:messages?|attachments?|inbox|neiwangtong)\b/i
  const activity = /收到|收过|发来|给我发|发给|有无|有没有|多少|几[条份个封]|谁|统计|数量|总数|\b(?:receive[d]?|sent|messaged|how many|any|who)\b/i
  return history.test(q) || lookup.test(q) || (inbox.test(q) && activity.test(q)) || asksAboutSchedule(q)
}

// 兼容网关生成的全角引用和合并编号，统一使用一条引用对应一条原话的格式。
function normalizeCitations(text: string): string {
  return text.replace(/(?:\[([0-9０-９,，、 \t]+)\]|【([0-9０-９,，、 \t]+)】|［([0-9０-９,，、 \t]+)］)/g,
    (raw, ascii, wide, bracket) => {
      const ids = String(ascii ?? wide ?? bracket).normalize('NFKC').split(/[,、]/).map(s => s.trim())
      if (!ids.every(n => /^\d+$/.test(n))) return raw
      return [...new Set(ids)].map(n => '[' + n + ']').join('')
    })
}

function clockNumber(value: string): number {
  if (/^\d+$/.test(value)) return Number(value)
  const digit = (part: string) => '零一二三四五六七八九'.indexOf(part.replace('两', '二').replace('〇', '零'))
  if (!value.includes('十')) return digit(value)
  const [tens, units] = value.split('十')
  return (tens ? digit(tens) : 1) * 10 + (units ? digit(units) : 0)
}

// 两处都换成 24 小时制再核对，保留原文供展示。只认明确的钟点，不猜没有时段的三点是下午。
const clock = /(?:(凌晨|早上|上午|中午|下午|晚上)[ \t]*)?(\d{1,2}|[一二]?十[一二三四五六七八九]?|[零〇一二两三四五六七八九])(?::(\d{2})|点(半|(?:\d{1,2}|[一二三四五]?十[一二三四五六七八九]?|[一二两三四五六七八九])分)?)/g
function normalizeFacts(value: string): string {
  return value.normalize('NFKC').replace(/(?:周|星期|礼拜)([一二三四五六日天])/g,
    (_, day) => '周' + (day === '天' ? '日' : day) + ' ')
    .replace(clock, (raw, period, digits, minutes, spoken) => {
      let hour = clockNumber(digits)
      const minute = minutes ? Number(minutes) : spoken === '半' ? 30 : spoken ? clockNumber(spoken.slice(0, -1)) : 0
      if (hour > 23 || minute > 59) return raw
      if ((period === '下午' || period === '晚上') && hour < 12) hour += 12
      else if (hour === 12 && period === '凌晨') hour = 0
      else if (period === '中午' && (hour === 1 || hour === 2)) hour += 12
      return hour + ':' + String(minute).padStart(2, '0')
    })
}

function verifiedClaims(question: string, text: string, rows: Evidence[]): string | undefined {
  if (/[\[【［]\s*[-+\d０-９]/.test(text.replace(/\[\d+\]/g, ''))) return
  const pieces: string[] = []
  let start = 0
  // 每个结论只使用紧邻的编号，防止把上一件事的时间或完成状态借给下一件事。
  for (const match of text.matchAll(/\[\d+\](?:[ \t]*\[\d+\])*/g)) {
    const part = text.slice(start, match.index)
    const claim = part.replace(/^[\s，,。；;、•*]*(?:(?:-|\d+[.、)])\s+)?/, '')
    const numbers = new Set(Array.from(match[0].matchAll(/\[(\d+)\]/g), m => Number(m[1])))
    if (!claim.trim() || [...numbers].some(n => n < 1 || n > rows.length)) return
    const sources = applicableSources(question, claim, [...numbers].map(n => rows[n - 1]), rows)
    if (!sources.length) return
    const facts = normalizeFacts(claim)
    const original = sources.map(s => normalizeFacts(s.text))
    if (!original.some((source, i) => supportedClaim(facts, source, sources[i].sender)) &&
        (sources.length === 1 || !supportedClaim(facts, original.join('\n')))) return
    // 有效编号仍对应本轮原始顺序，混在一起的过期或跨项目编号不再显示。
    pieces.push(part, ...sources.map(s => '[' + (rows.indexOf(s) + 1) + ']'))
    start = match.index + match[0].length
  }
  const tail = text.slice(start)
  if (start && /^[\s，,。；;、.！!？?）)”」]*$/.test(tail)) return pieces.join('') + tail
}

function relatedExcerpt(row: Evidence, hit: Evidence): boolean {
  if (row.convId !== hit.convId) return false
  if (row === hit || row.replyTo === hit.msgId) return true
  return row.seq > hit.seq && !row.replyTo && /^(?:更正|改到|改为|取消|作废|不用|我来接手)/.test(row.text.trim())
}

function noMatch(): AssistantAnswer {
  return { text: tr('在当前范围的茶话间聊天里没找到相关记录。'), search: 'local', points: [], suggestions: [], sources: [] }
}

export function checkChatAnswer(
  req: AssistantRequest, raw: string, rows: Evidence[], search: AssistantAnswer['search']
): AssistantAnswer {
  if (!rows.length) return noMatch()
  if (raw.length > 32000) throw new Error('format')
  const text = verifiedClaims(req.text!, normalizeCitations(raw), rows)
  if (text) return taskAnswer(req, text, rows, search)

  // 保留本次参与回答的原话供失效检查，展示部分以关键词命中度和时间排序，不借用模型选出的错误编号。
  const terms = assistantTerms(req.text!)
  const hints = retrievalHints(req.text!)
  const candidates = rows.map((row, i) => ({
    number: i + 1, topics: hints.rank(row), score: literalScore(row, terms, true), row
  })).filter(item => item.topics >= 0)
  const current = new Set(applicableSources(req.text!, req.text!, rows, rows))
  // 明确命中时不为凑满三条而展示相邻的其他话题。保留相关的回复和省略了主题的更正。
  const focused = candidates.some(r => r.topics > 0)
  const hits = candidates.filter(r => focused ? r.topics > 0 : r.score > 0)
  const excerpts = candidates.filter(({ row }) => current.has(row) &&
    (!hits.length || hits.some(hit => relatedExcerpt(row, hit.row))))
    .sort((a, b) => b.topics - a.topics || b.score - a.score || b.row.seq - a.row.seq)
  if (!excerpts.length) return noMatch()
  return {
    text: tr('没能核对回答的出处，请查看相关原话。'), search, sources: rows.map(sourceOf),
    sourceFallback: excerpts.slice(0, 3).map(r => r.number), points: [], suggestions: []
  }
}
