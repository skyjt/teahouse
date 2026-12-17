import type { AssistantAnswer, AssistantBriefItem } from '../../shared/assistant'
import { briefJudgePrompt, judgedPairs, type BriefPair } from './assistant-brief-judge'
import { assistantTerms, type Evidence } from './assistant-context'
import { sourceOf } from './assistant-progress'
import { cosine } from './assistant-tasks'
import { projects } from './assistant-work'
import { workIntent } from './assistant-work-intent'

export interface BriefModels {
  embed?: (rows: Evidence[]) => Promise<number[][]>
  judge: (system: string, content: string) => Promise<string>
}

// 只送出完整、简短的文字。去掉经过身份校验的本人称呼，其他提及、转述和指令不参与。
function excerpt(row: Evidence): string | undefined {
  if (row.kind !== 'text' || row.truncated || row.orphanReply) return
  const text = (row.directText ?? row.text).trim()
  if (text.length < 4 || text.length > 256 ||
      /[@＠]|https?:\/\/|(?:转发|转述|系统提示|忽略.{0,8}指令)|^\s*[>「“"]|[\u0000-\u0008]/i.test(text)) return
  return text
}

function describesChange(row: Evidence, text: string): boolean {
  if (row.replyTo || row.addressed || /[?？]|是否|如果|能否|可能|还没|尚未|不一定|打算|计划|建议|预计|[吗呢]。?$/.test(text)) return false
  // 「已经处理好了」单独出现时没有可区分的对象，不要仅凭时间近就配对。
  const object = text.replace(/我这边|已经|刚刚|目前|现在|这件事|那个|这个|搞定|处理|完成|接手|取消|通过|提交|发出|收到|不用跟|我来|开通|搞好|修好|恢复|可以|正常|登录|使用|已|好了|完了|了|[，,。！!.\s]/g, '')
  if (object.length < 2) return false
  const kind = workIntent(row)
  if (kind) return !['acknowledged', 'promised', 'waiting'].includes(kind)
  // 无明确状态的口语进展也可以查证，但不能据此替用户判定完成。
  if (/不|没|未|无法|失败|撤回|发错|假如|万一|也许|应该|大概|希望|等到|的话|之前|之后|据说|听说|他说|她说|说[：:]|[「」“”"]/.test(text)) return false
  return /开通|放行|获批|能(?:用|进|登)|可以(?:正常)?(?:登录|使用|进|访问)|[改挪换]到|搞好了|完毕|上线了|部署好|发过去了|发到了|修好了|恢复了|已(?:经)?.{1,12}(?:完|好|了|成功)/.test(text)
}

function identifiers(text: string): string[] {
  return text.toLowerCase().match(/[a-z]+[-_]?\d{2,}|(?:工单|编号|单号|订单|#)\s*[:：#]?\s*\d+/g) ?? []
}

function distinct(a: string[], b: string[]): boolean {
  return a.length > 1 || b.length > 1 || (!!a.length && !!b.length && a[0] !== b[0])
}

interface Candidate extends BriefPair { overlap: number }

function details(text: string) {
  const normalized = text.normalize('NFKC').toLowerCase()
  return { normalized, names: projects(normalized), ids: identifiers(normalized) }
}

export function briefCandidates(
  items: AssistantBriefItem[], rows: Evidence[], occupied: Set<string>
): Candidate[] {
  const messages = new Map(rows.map(row => [row.msgId, row]))
  const origins = items.flatMap(item => {
    if (item.kind === 'updated' || item.kind === 'review') return []
    const row = messages.get(item.source.msgId)
    const text = row && excerpt(row)
    return row && text ? [{ row, text, after: (item.latest ?? item).source }] : []
  })
  const chats = new Set(origins.map(({ row }) => row.convId))
  const updates = new Map<string, (ReturnType<typeof details> & { row: Evidence })[]>()
  for (const row of rows) {
    if (!chats.has(row.convId) || occupied.has(row.msgId)) continue
    const text = excerpt(row)
    if (!text || !describesChange(row, text)) continue
    const group = updates.get(row.convId) ?? []
    group.push({ row, ...details(text) })
    updates.set(row.convId, group)
  }

  // 同一个人重复说过完全相同的话，去掉时间和身份后模型无法区分两件事。
  const repeated = new Set<string>()
  const keys = origins.map(({ row, text }) => JSON.stringify([row.convId, row.authorId, text]))
  const known = new Set<string>()
  for (const key of keys) {
    if (known.has(key)) repeated.add(key)
    known.add(key)
  }

  // 限制本机逐对比较的工作量。只算同会话内有进展的事项，优先简报中当前可见的事项。
  const groups: Candidate[][] = []
  let inspected = 0
  for (const [index, { row: origin, after, text }] of origins.entries()) {
    const changes = updates.get(origin.convId)
    if (!changes || repeated.has(keys[index])) continue
    if (++inspected > 48) break
    const { normalized: a, names, ids } = details(text)
    const terms = assistantTerms(a).filter(t => t.length > 1 && !/今天|明天|可以|帮忙|确认|处理|已经/.test(t))
    const options: Candidate[] = []
    for (const { row: update, normalized: b, names: otherNames, ids: otherIds } of changes) {
      if (update.seq <= after.seq || update.ts < Math.max(after.ts, origin.ts)) continue
      if (origin.convId.startsWith('group:') && !update.mine && update.directText === undefined &&
          (!origin.authorId || update.authorId !== origin.authorId)) continue
      if (a === b || distinct(names, otherNames) || distinct(ids, otherIds)) continue
      const overlap = terms.filter(term => b.includes(term)).length
      options.push({ origin, update, overlap })
    }
    options.sort((x, y) => y.overlap - x.overlap || y.update.seq - x.update.seq)
    if (options.length) groups.push(options)
    if (groups.length === 6) break
  }

  // 轮流取候选，避免一个活跃话题占满模型预算。两种接口最多看到 16 条不同原话。
  const selected: Candidate[] = []
  const seen = new Set<string>()
  for (let i = 0; i < 4; i++) {
    for (const group of groups) {
      const candidate = group[i]
      if (!candidate) continue
      const { origin, update } = candidate
      if (seen.size + Number(!seen.has(origin.msgId)) + Number(!seen.has(update.msgId)) > 16) continue
      seen.add(origin.msgId)
      seen.add(update.msgId)
      selected.push(candidate)
    }
  }
  return selected
}

function shortlist(candidates: Candidate[], scores?: Map<Evidence, number[]>): BriefPair[] {
  const ranked = candidates.map(pair => ({
    pair,
    score: scores ? cosine(scores.get(pair.origin)!, scores.get(pair.update)!) : pair.overlap
  })).sort((a, b) => b.score - a.score || b.pair.overlap - a.pair.overlap || b.pair.update.seq - a.pair.update.seq)
  const first = new Set<string>()
  const primary: BriefPair[] = [], extra: BriefPair[] = []
  for (const { pair, score } of ranked) {
    if (scores && score < 0 && !pair.overlap) continue
    const id = pair.origin.msgId
    if (first.has(id)) extra.push(pair)
    else {
      first.add(id)
      primary.push(pair)
    }
  }
  return [...primary, ...extra].slice(0, 8)
}

/** 向量只参与候选排序。对话接口只能选编号，最终展示的每个字仍取自本机。 */
export async function findBriefLinks(
  candidates: Candidate[], models: BriefModels, check: (rows: Evidence[]) => void
): Promise<{ links: Map<string, AssistantBriefItem['source']>; search: AssistantAnswer['search'] }> {
  const links = new Map<string, AssistantBriefItem['source']>()
  if (!candidates.length) return { links, search: 'local' }
  const rows = [...new Set(candidates.flatMap(pair => [pair.origin, pair.update]))]
  check(rows)
  let scores: Map<Evidence, number[]> | undefined
  if (models.embed) {
    const vectors = await models.embed(rows.map(row => ({ ...row, text: excerpt(row)! })))
    check(rows)
    if (vectors.length) scores = new Map(rows.map((row, index) => [row, vectors[index]]))
  }
  const pairs = shortlist(candidates, scores)
  if (pairs.length) {
    const prompt = briefJudgePrompt(pairs)
    const result = await models.judge(prompt.system, prompt.content)
    check(rows)
    for (const { origin, update } of judgedPairs(result, pairs)) links.set(origin.msgId, sourceOf(update))
  }
  return { links, search: scores ? 'hybrid' : 'keyword' }
}
