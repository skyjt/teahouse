import type { AssistantRequest, AssistantSource, AssistantSourceRef } from '../../shared/assistant'
import { assistantTextLimit, offersReply, withoutSelfMention } from '../../shared/assistant-address'
import type { MessageView } from '../../shared/ipc'
import { nwtCaptureId, type NwtMode } from '../../shared/nwt'
import type { AppDatabase } from '../store/db'
import { toFtsQuery } from '../store/fts'
import { nwtInbox } from '../store/nwt-history'
import { fileNameSqlV20, matchTerms } from '../store/search-text'
import { IMAGE_FILE_EXTENSIONS } from '../../shared/media'
import type { InboxQuery } from './assistant-inbox'
import { hasTopic, literalScore, retrievalHints, searchLimits, semanticSample } from './assistant-retrieval'
import { messageIntent } from './assistant-intent'

type Incoming = Pick<MessageView, 'convId' | 'id' | 'kind' | 'isMine' | 'status'>
type UnreadBatch = { convId: string; count: number | null }
const batchLimit = 32
const progressLimit = 96
const briefPageSize = 256
export const briefDayLimit = 2048
const workDepth = 12
const workReplyLimit = 160
const maxConversations = 64
const recentSearchLimit = 64

// Only retain IDs observed since enabling. A count in an older database cannot reconstruct
// membership. In that case we can still offer a clearly labelled recent-message recap.
export class AssistantUnread {
  private readonly pending = new Map<string, string[]>()
  private readonly frozen = new Map<string, string[]>()

  constructor(private readonly notify: (event: UnreadBatch) => void) {}

  incoming(msg: Incoming): void {
    if (msg.isMine || msg.status !== 'sent' || msg.kind !== 'text') return
    const ids = this.pending.get(msg.convId) ?? []
    if (ids.length < batchLimit) ids.push(msg.id)
    this.pending.set(msg.convId, ids)
    if (this.pending.size > maxConversations) this.pending.delete(this.pending.keys().next().value!)
  }

  freeze(convId: string, count: number): void {
    if (!count) return
    const ids = this.pending.get(convId)
    this.pending.delete(convId)
    const batch = ids?.length === count ? ids : []
    this.frozen.delete(convId)
    this.frozen.set(convId, batch)
    if (this.frozen.size > maxConversations) this.clear(this.frozen.keys().next().value!)
    this.notify({ convId, count: batch.length })
  }

  ids(convId: string): string[] | undefined {
    return this.frozen.get(convId)
  }

  clear(convId?: string): void {
    if (convId === undefined) {
      this.pending.clear()
      for (const id of this.frozen.keys()) this.clear(id)
    } else {
      this.pending.delete(convId)
      if (this.frozen.delete(convId)) this.notify({ convId, count: null })
    }
  }
}

export interface Evidence extends AssistantSource {
  mine: boolean
  /** 仅在主进程内区分同名发言人。 */
  authorId?: string
  /** 唯一有效的本人提及去掉称呼后的正文，供本机关联接手、取消等后续消息。 */
  directText?: string
  addressed?: boolean
  truncated?: boolean
  orphanReply?: boolean
  conversation: string
  replyTo?: string
  kind: string
}

interface Row {
  convId: string
  msgId: string
  seq: number
  senderId: string
  mine: number
  ts: number
  text: string
  kind: string
  replyTo: string | null
  quotedOwner: string | null
  mentionData: string | null
  groupName: string | null
}

// Never select or send raw file_ref (paths, embedded table text, etc.).
const visibleText = `CASE WHEN m.kind='file' THEN ${fileNameSqlV20} ELSE m.content END`
const cols = `m.id AS msgId, m.conv_id AS convId, m.seq, m.ts, m.sender_id AS senderId, m.is_mine AS mine,
  m.reply_to AS replyTo, m.kind, substr(${visibleText}, 1, ${assistantTextLimit + 1}) AS text, g.name AS groupName,
  CASE WHEN m.reply_to IS NOT NULL THEN (
    SELECT CASE WHEN q.is_mine THEN q.sender_id ELSE '' END FROM messages q
    WHERE q.id=m.reply_to AND q.conv_id=m.conv_id AND q.seq<m.seq AND q.kind='text' AND q.status='sent'
  ) END AS quotedOwner,
  CASE WHEN c.type='group' AND m.kind='text' AND NOT m.is_mine AND json_valid(m.file_ref)
    THEN CASE WHEN json_type(m.file_ref, '$.mentionLinks')='array'
      THEN json_extract(m.file_ref, '$.mentionLinks') END END AS mentionData`
const joins = `JOIN conversations c ON c.id=m.conv_id
  LEFT JOIN groups g ON c.type='group' AND g.group_id=c.peer_or_group_id`
// 显式匹配 idx_messages_recent 的部分索引条件，日期过滤可走 (ts,seq)。
const eligible = "m.status='sent' AND m.status<>'recalled' AND m.kind IN ('text','file')"

export function localDay(question: string): [number, number] | undefined {
  const found = /昨天|昨日|今天|今日|前天|yesterday|today/i.exec(question)
  if (!found) return
  const n = /昨天|昨日|yesterday/i.test(found[0]) ? 1 : found[0] === '前天' ? 2 : 0
  const from = new Date()
  from.setHours(0, 0, 0, 0)
  from.setDate(from.getDate() - n)
  const end = new Date(from)
  end.setDate(end.getDate() + 1)
  return [from.getTime(), end.getTime()]
}

// 指定查找对象时，只用有命中的会话补上下文。开放式聊天问题才允许在没有命中时扩展语义候选。
const lookup = /帮我查(?:找|询|一下)?|查找|查询|查一下|搜一下|搜索|发过|谁发(?:给我|[了过的])?|谁说[了过的]?|发给我|who sent|\b(?:find|search)\b/gi
const chatQuestion = /聊天|消息|群里|群聊|同事|大家(?:怎么)?说|回顾|待办|未读|下文|联调|开通了吗|能登录吗|谁负责|chat history|messages?\b|in the (?:group|chat)/i

export function asksAboutSchedule(question: string): boolean {
  return /(?:联调|接口对接|联合调试|接口联测|评审会|验收会|组会|周会|培训|例会).{0,24}(?:几点|哪天|在哪[儿里]?|定在|改到|改期|取消了吗)|(?:正式|生产|线上|测试)环境.{0,20}(?:什么时候|几点|哪天|改到)/.test(question)
}

// 引号内的原文、单独给出的文件名必须逐字匹配。找不到 v3 时不能用同一聊天里的 v2 补位。
function exactText(question: string): string | undefined {
  const quoted = /[「“"]([^」”"\n]{1,240})[」”"]/.exec(question)
  if (quoted) return quoted[1].trim().toLowerCase() || undefined
  const value = question.trim().toLowerCase().replace(/^(?:今天|昨天|昨日|今日|前天)?(?:谁(?:给我)?发(?:过|了|的)?|查找|搜索|搜一下|who sent\s+)?\s*/, '')
  return /^([\w\u3400-\u9fff-]{1,180}\.[a-z][a-z0-9]{1,7})[?？。]?$/.exec(value)?.[1]
}

/** Keep FTS literals small. Pairs allow e.g. "周五的联调定在几点" to find "周五 16:00 联调". */
export function assistantTerms(question: string): string[] {
  const targeted = question.search(lookup) >= 0
  const pieces = question.slice(0, 240).toLowerCase()
    .replace(lookup, ' ')
    .replace(/帮我|请问|一下|昨天|昨日|今天|今日|前天|哪些|什么|有没有|是不是|消息|聊天|记录|最近|怎么|关于|时候|yesterday|today/g, ' ')
    .match(/[\u3400-\u9fff]+|[a-z0-9_]+/g) ?? []
  const terms = new Set<string>()
  for (const piece of pieces) {
    if (/^(the|what|when|from|where|who|find|in|to|and|has|can|did|please|you|me|my|was|for|are)$/.test(piece)) continue
    if (piece.length >= 2 || question.trim() === piece) terms.add(piece)
    if (piece.length > 2 && /[\u3400-\u9fff]/.test(piece)) {
      for (let i = 0; i + 1 < piece.length; i++) terms.add(piece.slice(i, i + 2))
    }
  }
  // “同事说…”是问题的引子。仅凭“同事”匹配到的其他通知不能优先于话题本身。
  if (!targeted && terms.size > 1) {
    for (const term of ['同事', '群里', '群聊']) terms.delete(term)
  }
  return [...terms].slice(0, 18)
}

export function needsHistory(req: AssistantRequest): boolean {
  const q = req.text?.trim() ?? ''
  if (req.convId || /根据|结合|参考|查找|查询|帮我查|回顾|based on|search (?:my |our )?chat/i.test(q)) return true
  if (/^(?:(?:请问?|帮我|给我|麻烦|please|can you)\s*)*(写|拟|草拟|翻译|润色|改写|解释|介绍|生成|计算|编写|写作|什么是|什么叫|write\b|draft\b|translate\b|explain\b|what is\b)/i.test(q)) return false
  return !/^(你好|您好|在吗|早上好|谢谢|你是谁|hi|hello|thanks|who are you)[！!？?,，。.\s]*$/i.test(q) &&
    !/^[\d\s()+×÷*\/.=?？%+-]+(?:等于几|等于多少|是多少)?[?？]?$/.test(q)
}

export interface InboxEntry {
  channel: 'tea' | NwtMode
  name: string
  count: number
  /** 区分同名联系人和同名群。仅本机统计使用，不能放入模型的工具结果。 */
  id?: string
  groupId?: string
  group?: string
}

export class AssistantContext {
  constructor(private readonly db: AppDatabase, private readonly nameOf: (id: string) => string, private readonly selfId: string) {}

  // 统计与正文检索分开。选中会话时，即使请求全部来源也只能读取该茶话间会话。
  inbox(query: InboxQuery, convId: string | undefined, excluded: ReadonlySet<string>): InboxEntry[] {
    const { start, end, source, keyword, kind, unreadTotal } = query
    const group = query.scope === 'group'
    const sent = query.direction === 'sent'
    const unread = query.unread || unreadTotal
    const byGroup = group && (sent || unreadTotal)
    if (convId && (excluded.has(convId) || !convId.startsWith(group ? 'group:' : 'single:') ||
        (source !== 'tea' && source !== 'all'))) throw new Error('excluded')
    if ((unread && sent) || (group && source === 'ipmsg')) throw new Error('parameters')
    const entries: InboxEntry[] = []
    const normalize = (s: string) => s.normalize('NFKC').replace(/\s/g, '').toLowerCase()
    const sender = query.sender && normalize(query.sender)
    if (source === 'all' || source === 'tea') {
      const params: Record<string, string | number> = { type: group ? 'group' : 'single', excluded: JSON.stringify([...excluded]) }
      const where = ['c.type=@type', 'c.id NOT IN (SELECT value FROM json_each(@excluded))']
      if (convId) {
        params.convId = convId
        where.push('c.id=@convId')
      }
      if (unread) where.push('c.unread>0')
      const badge = unreadTotal && !kind && !keyword && !(group && sender)
      if (!badge) {
        params.self = this.selfId
        where.push("m.status='sent' AND m.status<>'recalled' AND m.kind<>'system'",
          sent ? 'm.is_mine=1 AND m.sender_id=@self' : 'm.is_mine=0 AND m.sender_id<>@self')
        if (!unreadTotal) {
          Object.assign(params, { start, end })
          where.push('m.ts>=@start AND m.ts<@end')
        }
      }
      if (kind === 'image') {
        const imageFile = IMAGE_FILE_EXTENSIONS.map(ext => `${fileNameSqlV20} LIKE '%${ext}'`).join(' OR ')
        where.push(`(m.kind='image' OR (m.kind='file' AND (${imageFile})))`)
      } else if (kind) {
        params.kind = kind
        where.push('m.kind=@kind')
      }
      if (keyword) {
        const text = `CASE WHEN m.kind IN ('file','image') THEN ${fileNameSqlV20} WHEN m.kind='text' THEN m.content END`
        where.push(matchTerms(text, [keyword], params))
      }
      const byAuthor = group && !sent && (!unreadTotal || !!sender)
      const identity = byAuthor ? 'm.sender_id' : 'c.peer_or_group_id'
      const rows = this.db.prepare(`
        SELECT c.id AS convId, ${identity} AS id, c.unread, p.nick, p.remark, g.name AS groupName,
          ${badge ? 'c.unread' : 'count(*)'} AS count
        FROM conversations c ${badge ? '' : 'JOIN messages m ON c.id=m.conv_id'}
        LEFT JOIN peers p ON p.node_id=${identity}
        LEFT JOIN groups g ON c.type='group' AND g.group_id=c.peer_or_group_id
        WHERE ${where.join(' AND ')}
        GROUP BY c.id${byAuthor ? ', m.sender_id' : ''}`)
        .all(params) as {
          convId: string; id: string; nick: string | null; remark: string | null
          groupName: string | null; count: number; unread: number
        }[]
      // 茶话间只保存会话角标，导入、撤回或系统事件都可能改变候选集合。
      // 仅在筛选覆盖全部可能来信时才能原样使用角标，不能把最近 N 条当成未读。
      const incoming = unread && !badge
        ? this.db.prepare('SELECT count(*) FROM messages WHERE conv_id=? AND is_mine=0').pluck() : undefined
      for (const row of rows) {
        const groupName = row.groupName || ''
        const targetGroup = group && !byAuthor
        const name = targetGroup ? groupName : this.nameOf(row.id) || row.remark || row.nick || ''
        const aliases = targetGroup ? [name] : [name, row.nick, row.remark]
        if (sender && !aliases.some(s => s && normalize(s) === sender)) continue
        if (incoming && (row.unread > row.count || row.count !== incoming.get(row.convId))) throw new Error('unread-range')
        entries.push({
          channel: 'tea', id: byGroup ? row.convId : row.id, name: byGroup ? groupName : name,
          count: unread ? row.unread : row.count, ...(group && { group: groupName, groupId: row.convId })
        })
      }
    }
    if (!convId && source !== 'tea') {
      const mode = source === 'all' ? undefined : source === 'nwt' ? 'native' : 'ipmsg'
      for (const row of nwtInbox(this.db, start, end, { ...query, mode })) {
        const key = nwtCaptureId(row.mode, row.key)
        if (excluded.has(key) || (sender && normalize(row.name) !== sender)) continue
        entries.push({
          channel: row.mode, name: byGroup ? row.group || '' : row.name, count: row.count,
          id: !byGroup && row.author ? nwtCaptureId(row.mode, row.author) : key,
          ...(group && { group: row.group, groupId: key })
        })
      }
    }
    return entries
  }

  private evidence(row: Row): Evidence {
    // 多读一个字区分恰好达到上限与被截断的正文。提及范围和客户端一样采用 UTF-16 偏移。
    const truncated = row.text.length > assistantTextLimit
    const excerpt = truncated ? row.text.slice(0, assistantTextLimit).replace(/[\uD800-\uDBFF]$/, '') : row.text
    const text = row.kind === 'file' ? '[文件] ' + excerpt.split(/[\\/]/).pop() : excerpt
    // 引用可在本批次之外。只检查同会话原消息的方向、作者和状态，不补发被引用的正文。
    const replyTo = row.quotedOwner !== null ? row.replyTo || undefined : undefined
    const mentionLinks = row.mentionData ? JSON.parse(row.mentionData) : undefined
    const addressed = !truncated && row.kind === 'text' && !row.mine && offersReply({
      convId: row.convId, senderId: row.senderId, isMine: false, kind: 'text', status: 'sent', text, replyTo,
      mentionLinks
    }, row.convId.startsWith('group:'), this.selfId, replyTo && row.quotedOwner
      ? { id: replyTo, convId: row.convId, isMine: true, senderId: row.quotedOwner, kind: 'text', status: 'sent' } : undefined)
    return {
      msgId: row.msgId, convId: row.convId, seq: row.seq, sender: row.mine ? '本人' : this.nameOf(row.senderId) || '同事',
      text, mine: !!row.mine, kind: row.kind, ts: row.ts, replyTo, authorId: row.senderId,
      directText: withoutSelfMention(text, mentionLinks, this.selfId),
      addressed: addressed || undefined, truncated: truncated || undefined,
      orphanReply: row.replyTo && !replyTo ? true : undefined,
      conversation: row.groupName || this.nameOf(row.convId.slice('single:'.length)) || '会话'
    }
  }

  private byIds(convId: string, ids: string[]): Evidence[] {
    const rows = this.db.prepare(`SELECT ${cols} FROM json_each(?) ids CROSS JOIN messages m ON m.id=ids.value
      ${joins} WHERE ${eligible} AND m.conv_id=? ORDER BY m.seq`)
      .all(JSON.stringify(ids), convId) as Row[]
    return rows.map(r => this.evidence(r))
  }

  /** 使用消息主键批量取回原话。清单不保存正文，重启或导入后需同时匹配原来的会话、序号和时间。 */
  referenceSources(refs: AssistantSourceRef[], originalOnly = false): Evidence[] {
    if (!refs.length) return []
    const rows = this.db.prepare(`SELECT ${cols} FROM json_each(?) refs
      CROSS JOIN messages m ON m.id=json_extract(refs.value, '$.msgId') ${joins}
      WHERE m.conv_id=json_extract(refs.value, '$.convId') AND m.seq=json_extract(refs.value, '$.seq')
        AND m.ts=json_extract(refs.value, '$.ts') AND m.status='sent' AND m.kind='text'
        ${originalOnly ? 'AND m.is_mine=1 AND m.reply_to IS NULL AND m.file_ref IS NULL' : ''}`)
      .all(JSON.stringify(refs)) as Row[]
    return rows.filter(r => !originalOnly || r.senderId === this.selfId)
      .map(r => this.evidence(r)).filter(r => !r.truncated && r.text.trim())
  }

  /** 同会话合并读取。明确引用的问题从最早的待办读起，短答或承诺需向前核对其他可能的话题。 */
  *todoWindows(refs: Evidence[]): Generator<{ anchors: Evidence[]; window: Evidence[] }> {
    if (!refs.length) return
    const groups = new Map<string, Evidence[]>()
    for (const ref of refs) {
      const group = groups.get(ref.convId) ?? []
      group.push(ref)
      groups.set(ref.convId, group)
    }
    const recent = this.db.prepare(`SELECT ${cols} FROM messages m ${joins}
      WHERE m.conv_id=? AND m.seq>=? AND m.kind='text' AND m.status='sent' ORDER BY m.seq DESC LIMIT ?`)
    const prior = this.db.prepare(`SELECT ${cols} FROM messages m ${joins}
      WHERE m.conv_id=? AND m.seq<? AND m.kind='text' AND m.status='sent' ORDER BY m.seq DESC LIMIT ?`)
    for (const [convId, anchors] of groups) {
      const first = anchors.reduce((min, row) => Math.min(min, row.seq), Infinity)
      const rows = recent.all(convId, first, progressLimit) as Row[]
      if (!rows.length) continue
      const window = rows.reverse().map(row => this.evidence(row))
      if (rows.length < progressLimit && (window[0].mine || window.some(row =>
        !row.truncated && !row.replyTo && !row.addressed && messageIntent(row.directText ?? row.text, row.mine)))) {
        // 不能仅因用户只收藏了第二个问题，就把后面的「收到」算成第二个问题的答复。
        const earlier = prior.all(convId, first, progressLimit - rows.length) as Row[]
        window.unshift(...earlier.reverse().map(row => this.evidence(row)))
      }
      yield { anchors, window }
    }
  }

  assertCurrent(rows: Evidence[]): void {
    if (!rows.length) return
    const groups = new Map<string, Evidence[]>()
    for (const source of rows) {
      const set = groups.get(source.convId) ?? []
      set.push(source)
      groups.set(source.convId, set)
    }
    for (const [id, group] of groups) {
      const current = this.byIds(id, group.map(r => r.msgId))
      if (group.length !== current.length || group.some(old => !current.some(now =>
        old.msgId === now.msgId && old.ts === now.ts && old.seq === now.seq && old.mine === now.mine &&
        old.text === now.text && old.kind === now.kind && old.sender === now.sender && old.authorId === now.authorId &&
        old.replyTo === now.replyTo && old.orphanReply === now.orphanReply &&
        old.addressed === now.addressed && old.directText === now.directText && old.truncated === now.truncated))) throw new Error('stale')
    }
  }

  conversation(req: AssistantRequest, batch?: string[]): { rows: Evidence[]; unreadCount?: number } {
    const convId = req.convId!
    if (req.task === 'recap' && batch?.length) {
      const rows = this.byIds(convId, batch)
      // 如果已在这批未读里答过或随后有人接手，旧批次无法代表当前进展，回退到带时间范围的最近消息。
      if (rows.length === batch.length && rows.every(r => !r.mine && r.kind === 'text') &&
          !this.db.prepare(`SELECT 1 FROM messages WHERE conv_id=? AND kind='text' AND status='sent'
            AND seq>=? AND id NOT IN (SELECT value FROM json_each(?)) LIMIT 1`)
            .get(convId, rows[0].seq, JSON.stringify(batch))) {
        return { rows, unreadCount: rows.length }
      }
    }
    const target = req.task === 'reply' ? this.byIds(convId, [req.messageId!])[0] : undefined
    if (req.task === 'reply' && (!target || target.mine || target.kind !== 'text')) throw new Error('stale')
    const rows = this.db.prepare(`SELECT ${cols} FROM messages m ${joins}
      WHERE m.conv_id=? AND m.kind='text' AND m.status='sent' ORDER BY m.seq DESC LIMIT ?`)
      .all(convId, target ? 10 : batchLimit) as Row[]
    const recent = rows.reverse().map(r => this.evidence(r))
    if (target && !recent.some(r => r.msgId === target.msgId)) recent.unshift(target)
    return { rows: recent }
  }

  /** 主动提醒只查当前会话的短窗口。按 (conv_id, ts, seq) 倒序读取，不扫描其它会话。 */
  followUpText(convId: string, start: number, now: number): Evidence[] {
    const rows = this.db.prepare(`SELECT ${cols} FROM messages m ${joins}
      WHERE m.conv_id=? AND c.muted=0 AND m.kind='text' AND m.status='sent' AND m.ts BETWEEN ? AND ?
      ORDER BY m.ts DESC, m.seq DESC LIMIT 256`).all(convId, start, now) as Row[]
    return rows.reverse().map(row => this.evidence(row))
  }

  /** 有界的本机进展查找。取连续文字，避免只命中提问而漏掉不包含关键词的答复。 */
  recentText(convId: string | undefined, excluded: string[]): Evidence[] {
    const scope = convId ? 'AND m.conv_id=@convId' : ''
    const rows = this.db.prepare(`SELECT ${cols} FROM messages m ${joins}
      WHERE m.kind='text' AND m.status='sent' ${scope}
        AND m.conv_id NOT IN (SELECT value FROM json_each(@excluded))
      ORDER BY m.seq DESC LIMIT ${progressLimit}`)
      .all({ ...(convId && { convId }), excluded: JSON.stringify(excluded) }) as Row[]
    return rows.reverse().map(row => this.evidence(row))
  }

  /** 各段共用一个接收序号上界。只有主动查找后续时才补读更早的五天。 */
  *briefPages(convId: string | undefined, excluded: string[], start: number, today: number, now: number, earlier?: number) {
    const upper = this.db.prepare('SELECT max(seq) FROM messages').pluck().get() as number | null
    if (upper === null) return
    const page = this.db.prepare(`SELECT ${cols} FROM messages m ${joins}
      WHERE m.kind='text' AND m.status='sent' AND m.status<>'recalled'
        ${convId ? 'AND m.conv_id=@convId' : ''}
        AND m.conv_id NOT IN (SELECT value FROM json_each(@excluded))
        AND m.seq<=@upper AND m.ts>=@from AND (m.ts,m.seq)<(@until,@seq)
      ORDER BY m.ts DESC,m.seq DESC LIMIT ${briefPageSize + 1}`)
    const scope = { ...(convId && { convId }), excluded: JSON.stringify(excluded), upper }
    const periods = [[start, today], [today, now + 1]]
    if (earlier !== undefined) periods.push([earlier, start])
    for (const [from, end] of periods) {
      let until = end, seq = 0
      for (let read = 0; read < briefDayLimit; read += briefPageSize) {
        const rows = page.all({ ...scope, from, until, seq }) as Row[]
        if (!rows.length) break
        const more = rows.length > briefPageSize
        if (more) rows.pop()
        const last = rows[rows.length - 1]
        yield { rows: rows.map(row => this.evidence(row)), partial: more && read + rows.length === briefDayLimit }
        if (!more) break
        until = last.ts
        seq = last.seq
      }
    }
  }

  /** 最近的“改到周五”可能指向已被其他项目挤出全文候选的旧标题。按主键回查引用链。 */
  recentWork(convId: string | undefined, excluded: string[]): Evidence[] {
    const recent = this.recentText(convId, excluded)
    const known = new Map(recent.map(row => [row.msgId, row]))
    let batch = recent
    for (let depth = 0; depth < workDepth && known.size < recent.length + progressLimit; depth++) {
      const refs = batch.filter(row => row.replyTo && !row.truncated && !known.has(row.replyTo))
        .map(({ convId, replyTo, seq }) => ({ convId, replyTo, seq }))
      if (!refs.length) break
      const parents = this.db.prepare(`SELECT ${cols} FROM json_each(?) child
        CROSS JOIN messages m ON m.id=json_extract(child.value,'$.replyTo')
          AND m.conv_id=json_extract(child.value,'$.convId') AND m.seq<json_extract(child.value,'$.seq')
        ${joins} WHERE m.kind='text' AND m.status='sent' LIMIT ?`)
        .all(JSON.stringify(refs), recent.length + progressLimit - known.size) as Row[]
      batch = parents.map(row => this.evidence(row))
      for (const row of batch) known.set(row.msgId, row)
    }
    return [...known.values()]
  }

  private indexedRows(words: string[], limit: number, where: string, params: Record<string, string | number>): Row[] {
    const query = words.map(toFtsQuery).filter(Boolean).join(' OR ')
    if (!query) return []
    // 全文索引不含会话、日期。常用词在全库命中很多时，逐条回表排除其他群会阻塞主进程。
    // 沿用聊天搜索的高频探测，只在有范围的连续中文查找中改走会话或日期索引。
    if ((params.conv || params.start !== undefined) && words.every(word => /^[\u3400-\u9fff]+$/.test(word)) &&
        this.db.prepare('SELECT 1 FROM messages_fts WHERE messages_fts MATCH ? LIMIT 1 OFFSET 2048').get(query)) {
      const bindings: Record<string, string | number> = { ...params, limit }
      const match = words.map((word, i) => {
        bindings['term' + i] = word
        return `instr(${visibleText}, @term${i}) > 0`
      }).join(' OR ')
      return this.db.prepare(`SELECT ${cols} FROM messages m ${joins}
        WHERE ${where} AND (${match})
        ORDER BY ${params.start !== undefined ? 'm.ts DESC,' : ''} m.seq DESC LIMIT @limit`).all(bindings) as Row[]
    }
    // 先取最近的命中。默认顺序会让早期的重复通知占满名额，漏掉后来的更正。
    return this.db.prepare(`SELECT ${cols} FROM messages_fts f JOIN messages m ON m.id=f.msg_id ${joins}
      WHERE messages_fts MATCH @query AND ${where} ORDER BY f.rowid DESC LIMIT @limit`)
      .all({ ...params, query, limit }) as Row[]
  }

  /** 查找命名事项时补上较早的全文命中。 */
  indexedWork(convId: string | undefined, excluded: string[], subjects: string[]): Evidence[] {
    const hits = this.indexedRows(subjects, 48, `m.kind='text' AND m.status='sent'
      ${convId ? 'AND m.conv_id=@conv' : ''} AND m.conv_id NOT IN (SELECT value FROM json_each(@excluded))`,
      { ...(convId && { conv: convId }), excluded: JSON.stringify(excluded) })
    return hits.map(hit => this.evidence(hit))
  }

  /** 沿引用向下查找，限制深度与总条数。每一步重新检查会话、序号、类型及发送状态。 */
  workReplies(roots: Evidence[]): { rows: Evidence[]; incomplete: boolean } {
    if (!roots.length) return { rows: [], incomplete: false }
    const replies = this.db.prepare(`SELECT ${cols} FROM json_each(?) parent
      CROSS JOIN messages m ON m.reply_to=json_extract(parent.value,'$.msgId')
        AND m.conv_id=json_extract(parent.value,'$.convId') AND m.seq>json_extract(parent.value,'$.seq')
      ${joins} WHERE m.reply_to IS NOT NULL AND m.kind='text' AND m.status='sent'
        AND m.id NOT IN (SELECT value FROM json_each(?)) LIMIT ?`)
    const rootIds = JSON.stringify(roots.map(row => row.msgId))
    const rows: Evidence[] = []
    let parents = roots
    for (let depth = 0; parents.length; depth++) {
      const refs = parents.map(({ msgId, convId, seq }) => ({ msgId, convId, seq }))
      const next = replies.all(JSON.stringify(refs), rootIds, depth === workDepth ? 1 : workReplyLimit + 1 - rows.length) as Row[]
      if (depth === workDepth && next.length) return { rows, incomplete: true }
      parents = []
      for (const row of next) {
        if (rows.length === workReplyLimit) return { rows, incomplete: true }
        const evidence = this.evidence(row)
        rows.push(evidence)
        if (!evidence.truncated && evidence.text.trim()) parents.push(evidence)
      }
    }
    return { rows, incomplete: false }
  }

  private withNeighbors(hits: Evidence[], day?: [number, number]): Evidence[] {
    // seq 是全库序号。先用 (conv_id, seq) 在命中所属会话各取前一条、后两条，再过滤类型和状态，
    // 避免跨会话、跨过大段不合格消息或扫完整个会话。只有已通过排除检查的命中可作为起点。
    const nearby = this.db.prepare(`WITH earlier AS (
        SELECT id FROM messages WHERE conv_id=@conv AND seq<@seq ORDER BY seq DESC LIMIT 1
      ), later AS (
        SELECT id FROM messages WHERE conv_id=@conv AND seq>@seq ORDER BY seq LIMIT 2
      )
      SELECT ${cols} FROM (SELECT id FROM later UNION ALL SELECT id FROM earlier) n
      CROSS JOIN messages m ON m.id=n.id ${joins}
      WHERE m.conv_id=@conv AND ${eligible} ORDER BY m.seq`)
    const selected = new Map<string, Evidence>()
    // 把强命中与后续接手、更正一起保留在关键词预算内；传给模型前由调用方统一按消息顺序排列。
    for (const hit of hits.slice(0, 3)) {
      selected.set(hit.msgId, hit)
      const rows = nearby.all({ conv: hit.convId, seq: hit.seq }) as Row[]
      for (const row of rows) {
        if (day && (row.ts < day[0] || row.ts >= day[1])) continue
        selected.set(row.msgId, this.evidence(row))
      }
    }
    for (const hit of hits) selected.set(hit.msgId, hit)
    return [...selected.values()]
  }

  // 纯语义命中可能是过时提议，补回相邻的明确引用和更正，不能排挤已选的精确结果。
  completeMatches(req: AssistantRequest, keyword: Evidence[], merged: Evidence[], range?: [number, number],
    originalQuestion = req.text!): Evidence[] {
    if (merged.length >= 14) return merged
    const selected = new Map(merged.map(row => [row.msgId, row]))
    const known = new Set(keyword.map(row => row.msgId))
    const extra = merged.filter(row => !known.has(row.msgId)).slice(0, 2)
    if (!extra.length) return merged
    const hints = retrievalHints(originalQuestion)
    const { mine } = searchLimits(originalQuestion)
    for (const row of this.withNeighbors(extra, range ?? localDay(originalQuestion))) {
      if (selected.size >= 14) break
      if (selected.has(row.msgId) || (mine !== undefined && row.mine !== mine) || hints.rank(row) < 0) continue
      const related = extra.some(hit => row.convId === hit.convId && (
        hit.replyTo === row.msgId || row.replyTo === hit.msgId ||
        (!row.replyTo && row.seq > hit.seq && Math.abs(row.ts - hit.ts) < 86400000 &&
          /^(?:更正|改为|改到|取消|作废|不用|我来接手)/.test(row.text.trim()))))
      if (related) selected.set(row.msgId, row)
    }
    return [...selected.values()]
  }

  // 不能仅从命中的正文推断联系人。即使对方会话被排除，或者这个日期没有来信，
  // 仍要知道用户点了名，不能转而匹配另一人的同一关键词。
  private namedPeople(question: string, rows: Iterable<Evidence>): Set<string> {
    const text = question.toLowerCase()
    const named = (name: string) => name.length >= 2 && name !== '同事' && name !== '会话' && text.includes(name.toLowerCase())
    const people = new Set(this.db.prepare('SELECT node_id FROM peers WHERE ' +
      '(length(nick)>=2 AND instr(@text,lower(nick))) OR (length(remark)>=2 AND instr(@text,lower(remark)))')
      .pluck().all({ text }) as string[])
    // 兼容尚未写入通讯录的对方显示名。只读已有私聊的联系人标识，不读聊天原文。
    if (/给|发|传|寄|说|回复|私聊/.test(text)) {
      const ids = this.db.prepare("SELECT c.peer_or_group_id FROM conversations c LEFT JOIN peers p " +
        "ON p.node_id=c.peer_or_group_id WHERE c.type='single' AND p.node_id IS NULL").pluck().all() as string[]
      for (const id of ids) if (named(this.nameOf(id))) people.add(id)
    }
    for (const row of rows) {
      if (!row.mine && row.authorId && named(row.sender)) people.add(row.authorId)
      if (row.convId.startsWith('single:') && named(row.conversation)) people.add(row.convId.slice('single:'.length))
    }
    return people
  }

  search(req: AssistantRequest, excluded: string[], memories?: (day?: [number, number]) => Evidence[], range?: [number, number],
    originalQuestion = req.text!, semantic = true):
    { matches: Evidence[]; candidates: Evidence[] } {
    if (!req.text?.trim() || !originalQuestion.trim() || !needsHistory({ ...req, text: originalQuestion })) {
      return { matches: [], candidates: [] }
    }
    const question = req.text
    const terms = assistantTerms(question)
    const exact = exactText(originalQuestion) ?? exactText(question)
    if (!exact && !toFtsQuery(question.slice(0, 240))) return { matches: [], candidates: [] }
    const exactFile = !!exact && /\.[a-z][a-z0-9]{1,7}$/.test(exact)
    const day = range ?? localDay(originalQuestion) ?? localDay(question)
    const { mine, kind } = searchLimits(originalQuestion)
    const params: Record<string, number | string> = { excluded: JSON.stringify(excluded) }
    let where = eligible + ' AND m.conv_id NOT IN (SELECT value FROM json_each(@excluded))'
    if (kind) {
      where += ' AND c.type=@kind'
      params.kind = kind
    }
    if (mine !== undefined) {
      where += mine ? ' AND m.is_mine=1 AND m.sender_id=@self' : ' AND m.is_mine=0 AND m.sender_id<>@self'
      params.self = this.selfId
    }
    // 先查群名再查正文。即使指定群被排除或没有消息，也不能用别的群补位。
    const groups = kind === 'group' ? this.db.prepare('SELECT group_id FROM groups WHERE length(name)>=2 AND instr(?,name)>0')
      .pluck().all(originalQuestion) as string[] : []
    if (groups.length) {
      where += ' AND g.group_id IN (SELECT value FROM json_each(@groups))'
      params.groups = JSON.stringify(groups)
    }
    let conv = req.convId
    if (!conv && excluded.length) {
      // 大量会话被排除时，若只剩一个会话，直接利用会话索引读取最近消息和全文候选。
      const allowed = this.db.prepare('SELECT id FROM conversations WHERE id NOT IN (SELECT value FROM json_each(?)) LIMIT 2')
        .pluck().all(params.excluded) as string[]
      if (!allowed.length) return { matches: [], candidates: [] }
      if (allowed.length === 1) conv = allowed[0]
    }
    if (conv) {
      if (excluded.includes(conv)) return { matches: [], candidates: [] }
      where += ' AND m.conv_id=@conv'
      params.conv = conv
    }
    if (day) {
      where += ' AND m.ts>=@start AND m.ts<@end'
      params.start = day[0]
      params.end = day[1]
    }
    const page = this.db.prepare(`SELECT ${cols} FROM messages m ${joins}
      WHERE ${where} ORDER BY ${day ? 'm.ts DESC,' : ''} m.seq DESC LIMIT @limit OFFSET @offset`)
    const recent = page.all({ ...params, limit: recentSearchLimit, offset: 0 }) as Row[]
    const mayHaveMore = recent.length === recentSearchLimit
    const inScope = (row: Evidence) => (!kind || row.convId.startsWith(kind + ':')) &&
      (mine === undefined || row.mine === mine) && (!groups.length || groups.includes(row.convId.slice('group:'.length))) &&
      (!conv || row.convId === conv) && !excluded.includes(row.convId) && (!day || (row.ts >= day[0] && row.ts < day[1]))
    const remembered = new Map((memories?.(day) ?? []).filter(inScope).map(row => [row.msgId, row]))
    const unique = new Map(remembered)
    const add = (rows: Row[]) => {
      for (const row of rows) if (!unique.has(row.msgId)) unique.set(row.msgId, this.evidence(row))
    }
    const collect = (words: string[], limit: number) => {
      if (words.length && mayHaveMore) add(this.indexedRows(words, limit, where, params))
    }
    add(recent)
    if (exact && toFtsQuery(exact)) collect([exact], 64)
    else collect(terms, 64)
    // 有些附件的正文为空，只有文件名索引能找到它。沿用该索引的类型条件，只取文件。
    if (exactFile && mayHaveMore) {
      add(this.db.prepare(`SELECT ${cols} FROM messages m ${conv ? '' : 'INDEXED BY idx_messages_files'} ${joins}
        WHERE ${where} AND m.kind IN ('file','image') AND m.kind='file'
          AND ${fileNameSqlV20} = @name COLLATE NOCASE
        ORDER BY m.ts DESC, m.seq DESC LIMIT 64`).all({ ...params, name: exact }) as Row[])
    }
    const targeted = question.search(lookup) >= 0 || originalQuestion.search(lookup) >= 0
    const review = (!targeted && /回顾|待办|未完成|有哪些事|没下文|昨天发生|what (?:happened|was left)/i.test(question)) ||
      (!terms.length && question === originalQuestion && !!(day || req.convId))
    const chat = !!req.convId || !!kind || chatQuestion.test(originalQuestion) || asksAboutSchedule(originalQuestion)
    const literal = !!exact || /(?:[\w\u3400-\u9fff-]+\.[a-z0-9]{2,8}\b|[a-z]+[-_]?\d{3,}|字面|原样匹配|关键词)/i.test(originalQuestion + '\n' + question)
    const people = this.namedPeople(originalQuestion, unique.values())
    const named = people.size > 0
    const byPerson = named && (mine !== undefined || !!kind || /说|发|传|寄|告诉|回复/.test(originalQuestion)) &&
      !/谁(?:说到|提到|提起)|关于/.test(originalQuestion)
    const expand = chat && hasTopic(terms) && !targeted && !literal && !named && !review
    const hints = retrievalHints(originalQuestion, question)
    // 单独给相关说法留少量全文候选，避免普通字对挤占全部名额。仍使用同一份日期和会话过滤条件。
    if (expand) collect(hints.aliases, 24)
    // 工具只搜人名时，也要保留原问题里的正文线索，避免把对方的所有消息当作同等命中。
    const subject = byPerson && !exact && question !== originalQuestion ? assistantTerms(originalQuestion) : []
    if (subject.length) collect(subject, 24)
    const ranked = [...unique.values()].filter(row => !byPerson || (row.mine
      ? mine === true && row.convId.startsWith('single:') && people.has(row.convId.slice('single:'.length))
      : people.has(row.authorId!))).map(source => ({
      source, score: literalScore(source, terms, expand), topics: hints.rank(source),
      body: subject.length ? literalScore(source.text, subject, true) : 0,
      saved: Number(remembered.has(source.msgId))
    })).filter(r => r.topics >= 0).sort((a, b) => (expand && b.topics - a.topics) || b.body - a.body || b.score - a.score ||
      ((a.topics || a.score) && b.saved - a.saved) || b.source.seq - a.source.seq)
    // “验收清单”已完整命中时，别把另一群的“采购清单”及其前后文一起发出。
    // 所有词都匹配才收窄；多词分散在不同消息时，仍允许部分命中。
    const fullScore = terms.reduce((total, term) => total + term.length, 0)
    const threshold = (targeted || literal || byPerson) && fullScore && ranked[0]?.score === fullScore ? fullScore : 1
    const focused = expand ? Math.min(2, ranked[0]?.topics ?? 0) : 0
    const hits = ranked.filter(({ source, topics, score, body }) => {
      if (exactFile && source.kind === 'file') return source.text.replace(/^\[文件\]\s*/, '').toLowerCase() === exact
      if (exact) return source.text.toLowerCase().includes(exact)
      if (ranked[0].body > 0) return body > 0
      return focused ? topics >= focused : score >= threshold || review
    }).map(r => r.source)
    let matches = hits
    if (!exact && !byPerson && mine === undefined && hits.length) {
      if (focused || question !== originalQuestion) matches = this.completeMatches(req, [], hits, day, originalQuestion)
      else if (targeted || review || req.convId || chatQuestion.test(question)) {
        matches = this.withNeighbors(hits, day).filter(row => hints.rank(row) >= 0)
      }
    }
    // 没有命中时才另取向量候选。范围外的私聊尤其不能因「刚好是最近消息」入选。
    // 向量不可用时，备用候选不会进入对话模型。已有主题或精确限制时只排序原命中。
    if (!matches.length && semantic && expand && !hints.scope.project && !hints.scope.environment &&
        (req.convId || kind === 'group' || chatQuestion.test(originalQuestion)) && kind !== 'single') {
      if (mayHaveMore) add(page.all({ ...params, limit: 2 * recentSearchLimit, offset: recentSearchLimit }) as Row[])
      const pool = [...unique.values()].filter(row => (req.convId || row.convId.startsWith('group:')) && hints.rank(row) >= 0)
      return { matches, candidates: semanticSample(pool, 16) }
    }
    return { matches: matches.slice(0, 14), candidates: matches.slice(0, 16) }
  }
}
