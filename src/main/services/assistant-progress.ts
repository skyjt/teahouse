import type { AssistantAnswer, AssistantPoint, AssistantProgress, AssistantSource } from '../../shared/assistant'
import { tr } from '../../i18n'
import type { Evidence } from './assistant-context'
import { messageIntent } from './assistant-intent'

/** 一次查询内的一件事。保留过程，方便用最终进展覆盖早先的提问，也能回到本人曾经说过的话。 */
export interface Progress {
  progress: AssistantProgress
  source: Evidence
  history: Evidence[]
  promise?: Evidence
}

const near = 15 * 60_000
const related = 24 * 60 * 60_000

// 只用具体对象关联未引用的两句话。「采购清单」和「验收清单」不能因“清单”二字就合并。
function subject(text: string): string[] {
  const words = text.normalize('NFKC').toLowerCase()
    .replace(/不一定|不确定|还没|先看看|发得出|不敢保证|不能保证|没法|发不[了出]|暂时|没空|无法|明白|好的|知道了|没问题|\bok\b|来不及|\d{1,2}:\d\d/g, ' ')
    .replace(/@[^，,：:\s]+|https?:\/\/\S+/g, ' ')
    .replace(/(?:今天|明天|后天|明早|今晚|中午|下午|上午|晚上|下?周[一二三四五六日]|[一二三四五六七八九十两\d:]+点半?|之前|以前|稍后|按时|尽快|晚点|现在)/g, ' ')
    .replace(/(?:麻烦|帮忙|能不能|可不可以|方便|可以|一下|已经|不用|不必|需要|请问|如何|是否|收到|负责|接手|处理|提交|核对|确认|整理|打印|回复|答复|给个|准信|跟进|搞定|完成|取消|通知一下|发到|发给|发出|发完|群里|发群|发送|这份|那份|这个|那个|我来|你来|这边)/g, ' ')
    .replace(/[的了吗呢吧呀好给帮把将再来由我你您要能想发请在到已前后]/g, ' ')
  return words.match(/[\p{L}\p{N}]{2,}/gu) ?? []
}

function sameSubject(words: string[], terms: string[]): boolean {
  return words.some(word => terms.some(term => word === term ||
    (word.length >= 3 && term.length >= 3 && (word.includes(term) || term.includes(word))) ||
    (term.length === 2 && word.endsWith(term)) || (word.length === 2 && term.endsWith(word))))
}

// 无引用时「我来打印」不能接走“帮我核对账号”，即使两句话紧挨着。
function actions(text: string): string[] {
  return text.replace(/发(?!票|现|生|展|起)送?|提交|交付/g, '发送').replace(/检查|确认/g, '核对')
    .match(/发送|核对|打印|整理|跟进|安排|同步/g) ?? []
}

function compatible(thread: Progress, row: Evidence, next: AssistantProgress): boolean {
  const { progress, source, history } = thread
  if (progress === 'done' || progress === 'cancelled') return false
  if (next === 'acknowledged') return progress === 'waiting'
  if (next === 'promised') return progress !== 'taken'
  if (next === 'done' && !row.mine) {
    // 「我已发了」要能认出是接手的同一个人。不能靠两个同名的显示名消掉我的承诺。
    return progress === 'taken' && !!source.authorId && source.authorId === row.authorId
  }
  if (next === 'cancelled' && !row.mine && row.convId.startsWith('group:')) {
    return !!row.authorId && history.some(item => !item.mine && item.authorId === row.authorId)
  }
  return true
}

type Topic = { terms: string[]; verbs: string[] }

function match(threads: Progress[], row: Evidence, previous: Evidence | undefined, next: AssistantProgress,
  topics: Map<Evidence, Topic>) {
  if (row.orphanReply) return
  const text = row.directText ?? row.text
  // 即使引用了我的原话，另点他人的接手或取消也不应用到我身上。
  if (/[@＠]/.test(text) && !(row.mine && row.replyTo)) return
  const candidates = threads.filter(thread => compatible(thread, row, next))
  if (row.replyTo) return candidates.find(thread => thread.history.some(s => s.msgId === row.replyTo))
  const { terms, verbs } = topics.get(row)!
  const possible = !verbs.length || next === 'acknowledged' ? candidates : candidates.filter(thread =>
    thread.history.some(item => topics.get(item)!.verbs.some(verb => verbs.includes(verb))))
  if (terms.length) {
    const matches = possible.filter(item => Math.abs(row.ts - item.source.ts) <= related &&
      item.history.some(entry => sameSubject(topics.get(entry)!.terms, terms)))
    return matches.length === 1 ? matches[0] : undefined
  }
  if (!previous || Math.abs(previous.ts - row.ts) > near) return
  // 「收到」「十一点我发」等没有具体对象的短答，须紧接同会话内唯一可对应的问题。
  const recent = possible.filter(item => Math.abs(row.ts - item.source.ts) <= near)
  if (recent.length !== 1 || recent[0].source !== previous) return
  return recent[0]
}

export function conversationProgress(
  rows: readonly Evidence[], contiguous: boolean | ((previous: Evidence, current: Evidence) => boolean) = true
): Progress[] {
  const byChat = new Map<string, Progress[]>()
  const last = new Map<string, Evidence>()
  const topics = new Map<Evidence, Topic>()
  for (const row of [...rows].sort((a, b) => a.seq - b.seq)) {
    const previous = last.get(row.convId)
    last.set(row.convId, row)
    if (row.truncated || row.kind !== 'text') continue
    const text = row.directText ?? row.text
    const next = !row.mine && row.addressed ? 'waiting' : messageIntent(text, row.mine)
    if (!next) continue
    topics.set(row, { terms: subject(text), verbs: actions(text) })
    const threads = byChat.get(row.convId) ?? []
    byChat.set(row.convId, threads)
    const adjacent = previous && (typeof contiguous === 'function' ? contiguous(previous, row) : contiguous)
    const existing = next !== 'waiting' ? match(threads, row, adjacent ? previous : undefined, next, topics) : undefined
    if (existing) {
      existing.history.push(row)
      existing.source = row
      existing.progress = next
      if (next === 'promised') existing.promise = row
    } else if (next === 'waiting' || next === 'promised') {
      threads.push({ progress: next, source: row, history: [row], promise: next === 'promised' ? row : undefined })
    }
  }
  return [...byChat.values()].flat().sort((a, b) => b.source.seq - a.source.seq)
}

// 所有对外来源只复制 IPC 所需字段。成员 ID、提及数据和内部判定留在主进程。
export function sourceOf(row: Evidence): AssistantSource {
  const { convId, msgId, seq, sender, ts, text } = row
  const source: AssistantSource = { convId, msgId, seq, sender, ts, text }
  if (row.kind === 'file') source.file = true
  if (row.truncated) source.truncated = true
  return source
}

export function progressPoint(item: Progress, origin = item.history[0]): AssistantPoint {
  const { source, progress } = item
  // 待答项已有发言人和方向，只折叠开头经过身份核实的称呼。原始来源和模型材料保留原文。
  const direct = progress === 'waiting' && source.directText?.trimStart()
  const body = direct && source.text.endsWith(direct) ? direct.replace(/^[，,：:\s]+/, '') : source.text
  const excerpt = Array.from(body.trim())
  return {
    progress, text: excerpt.length > 100 ? excerpt.slice(0, 100).join('') + '…' : body.trim(),
    source: sourceOf(source), origin: origin === source ? undefined : sourceOf(origin)
  }
}

type Query = 'waiting' | 'promised' | 'taken' | 'cancelled' | 'changes'

// 只接管不带额外人名、日期或材料限制的盘点。其余问题仍沿用关键词、向量和模型问答。
export function progressQuery(text: string): Query | undefined {
  const q = text.normalize('NFKC').toLowerCase().trim().replace(/[?。.！!]+$/, '').replace(/\s+/g, '')
    .replace(/^(?:(?:请)?帮我(?:看一下|看看|查查)|最近|现在|目前)+/, '')
  if (/^(?:(?:还有)?谁(?:还)?在等我(?:答复|回复|回信|回应)|我还没(?:回复|答复)谁|我还需要回复谁|whois(?:still)?waitingformyreply)$/.test(q)) return 'waiting'
  if (/^(?:我(?:最近)?(?:真正|明确)?(?:答应|承诺)(?:过|了)?(?:哪些事(?:情)?|什么)|我有哪些承诺|whatdidipromise)$/.test(q)) return 'promised'
  if (/^(?:哪些事(?:情)?(?:已|已经)?(?:有人)?(?:转交|接手)(?:了)?或取消了?|whatwashandedofforcancelled)$/.test(q)) return 'changes'
  if (/^(?:谁接手了|哪些事(?:情)?(?:已|已经)?(?:有人)?(?:接手|转交)了?)$/.test(q)) return 'taken'
  if (/^哪些事(?:情)?(?:已|已经)?取消了?$/.test(q)) return 'cancelled'
}

/** 进展盘点只引用本机可查的原话，避免二次改写虚构责任、时间或完成状态。 */
export function progressAnswer(query: Query, rows: Evidence[]): AssistantAnswer {
  const matched = conversationProgress(rows).filter(item => {
    if (query === 'promised') return !!item.promise
    if (query === 'changes') return item.progress === 'taken' || item.progress === 'cancelled'
    return item.progress === query
  })
  const visible = matched.slice(0, 6)
  const points = visible.map(item => progressPoint(item,
    query === 'promised' && item.promise !== item.source ? item.promise : item.history[0]))
  const args = { 0: rows.length, 1: matched.length }
  let text = tr('最近 {0} 条文字中没有找到符合条件的明确记录。', args)
  if (!rows.length) text = tr('当前范围内没有可查的文字消息。')
  else if (matched.length) {
    if (query === 'waiting') text = tr('最近 {0} 条文字中，有 {1} 个问题可能还在等你答复。', args)
    else if (query === 'promised') text = tr('最近 {0} 条文字中，找到 {1} 件你明确答应过的事。', args)
    else text = tr('最近 {0} 条文字中，找到 {1} 条相关进展。', args)
    if (matched.length > visible.length) text += ' ' + tr('先显示最近 6 条。')
  }
  const sources = new Map<string, AssistantSource>()
  for (const item of visible) {
    for (const row of item.history) sources.set(row.msgId, sourceOf(row))
  }
  return { text, points, sources: [...sources.values()], search: 'local', suggestions: [] }
}
