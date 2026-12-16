import type DatabaseT from 'better-sqlite3'
import type {
  ConversationMessageHit,
  ConversationSearchOptions,
  FileRefView,
  FileHit,
  MessageGroupHit,
  SearchResult
} from '../../shared/ipc'
import type { PeerRegistry } from '../net/peer-registry'
import { peerMatchRank } from '../../shared/person-search'
import { searchTerms } from '../../shared/search-terms'
import { excerpt, fileNameSqlV20 as fileNameSql, matchTerms } from '../store/search-text'
import { toFtsQuery } from '../store/fts'
import { parsePkRef, pkPreview } from '../../shared/pk'
import { messagePreview } from '../store/msg-repo'

const visibleTextSql = `CASE WHEN kind IN ('file', 'image') THEN ${fileNameSql} ELSE content END`
type Params = Record<string, string | number>

export class SearchService {
  private readonly statementCache = new Map<string, DatabaseT.Statement>()

  constructor(
    private readonly db: DatabaseT.Database,
    private readonly registry: PeerRegistry,
    private readonly remarkOf: (nodeId: string) => string = () => ''
  ) {}

  query(raw: string, scope?: 'history'): SearchResult {
    const q = raw.trim()
    if (!q) return { peers: [], messageGroups: [], files: [] }

    // 联系人：全量（含离线），按备注/昵称/公司/部门/团队/IP 命中。
    // 主机名不参与全局搜索：同一台机器上的联调身份会共享主机名，容易产生无关结果（决议 #250）。
    const peers = scope === 'history' ? [] : this.registry
      .list()
      .map((r) => {
        const p = r.profile
        const remark = this.remarkOf(p.nodeId)
        const rank = peerMatchRank(q, p, remark, r.ip)
        return { r, remark, rank }
      })
      .filter(({ rank }) => rank > 0)
      // 截断前先匹配姓名，同分沿用通讯录的在线状态和昵称顺序。
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 20)
      .map(({ r, remark }) => ({
        nodeId: r.profile.nodeId,
        nick: r.profile.nick,
        remark,
        company: r.profile.company,
        dept: r.profile.dept,
        team: r.profile.team,
        avatar: r.profile.avatar,
        avatarHash: r.profile.avatarHash ?? '',
        host: r.profile.host,
        platform: r.profile.platform,
        ip: r.ip,
        mac: r.profile.mac,
        online: r.online,
        lastSeen: r.lastSeen,
        ver: r.profile.ver,
        caps: Array.isArray(r.profile.caps) ? r.profile.caps : []
      }))

    const terms = searchTerms(q)
    const params: Params = {}
    const messageMatch = matchTerms('content', terms, params)
    const source = this.messageSource(terms, params)
    const groups = this.statement(`
      SELECT conv_id AS convId, COUNT(*) AS n, MAX(ts) AS latestTs
      FROM ${source} WHERE ${messageMatch}
        AND kind IN ('text', 'pk') AND status <> 'recalled'
      GROUP BY conv_id ORDER BY latestTs DESC, conv_id LIMIT 10
    `).all(params) as Array<{ convId: string; n: number; latestTs: number }>
    const latest = this.statement(`
      SELECT id, kind, content, file_ref, ts, seq FROM messages
      WHERE conv_id = @convId AND ts = @latestTs AND kind IN ('text', 'pk')
        AND status <> 'recalled' AND ${messageMatch}
      ORDER BY seq DESC, id DESC LIMIT 1
    `)
    const messageGroups: MessageGroupHit[] = groups.map(({ convId, n, latestTs }) => {
      const row = latest.get({ ...params, convId, latestTs }) as {
        id: string; kind: string; content: string; file_ref: string | null; ts: number; seq: number
      }
      return {
        convId,
        peerId: convId.startsWith('single:') ? convId.slice(7) : convId,
        count: n,
        snippet: excerpt(row.content, terms),
        ...(row.kind === 'pk' ? { previewMessage: messagePreview(row) } : {}),
        latestSeq: row.seq,
        latestMsgId: row.id,
        ts: row.ts
      }
    })

    const fileMatch = matchTerms(fileNameSql, terms, params)
    const files = (this.statement(`
      SELECT id, conv_id AS convId, ${fileNameSql} AS name, ts, seq
      FROM messages WHERE kind IN ('file', 'image') AND status <> 'recalled' AND ${fileMatch}
      ORDER BY ts DESC, seq DESC, id DESC LIMIT 20
    `).all(params) as Array<{
      id: string; convId: string; name: string; ts: number; seq: number
    }>).map((row): FileHit => ({
      msgId: row.id,
      convId: row.convId,
      peerId: row.convId.startsWith('single:') ? row.convId.slice(7) : row.convId,
      name: row.name,
      ts: row.ts,
      seq: row.seq
    }))

    return { peers, messageGroups, files }
  }

  senders(convId: string | null): string[] {
    const filter = convId === null ? '' : 'AND conv_id = @convId'
    return this.statement(`
      SELECT DISTINCT sender_id FROM messages WHERE is_mine = 0 AND status <> 'recalled'
        AND kind IN ('text', 'pk', 'file', 'image') ${filter}
    `).pluck().all(convId === null ? {} : { convId }) as string[]
  }

  conversation(options: ConversationSearchOptions): ConversationMessageHit[] {
    const convId = options.convId?.trim()
    const terms = searchTerms(options.query)
    const kind =
      options.kind === 'image' || options.kind === 'file' || options.kind === 'message'
        ? options.kind
        : 'all'
    const limit =
      typeof options.limit === 'number' && Number.isInteger(options.limit)
        ? Math.max(1, Math.min(options.limit, 100))
        : 50
    const fromTs =
      typeof options.fromTs === 'number' && Number.isFinite(options.fromTs)
        ? Math.max(0, Math.floor(options.fromTs))
        : undefined
    const toTs =
      typeof options.toTs === 'number' && Number.isFinite(options.toTs)
        ? Math.max(0, Math.floor(options.toTs))
        : undefined
    if (options.convId !== null && (!convId || convId.length > 128)) return []
    if (fromTs !== undefined && toTs !== undefined && fromTs > toTs) return []

    const range = ["status <> 'recalled'"]
    const params: Record<string, string | number> = { limit }
    if (options.before) {
      range.push('(ts, seq, id) < (@beforeTs, @beforeSeq, @beforeId)')
      params.beforeTs = options.before.ts
      params.beforeSeq = options.before.seq
      params.beforeId = options.before.msgId
    }
    if (fromTs !== undefined) {
      range.push('ts >= @fromTs')
      params.fromTs = fromTs
    }
    if (toTs !== undefined) {
      range.push('ts <= @toTs')
      params.toTs = toTs
    }
    const clauses = [...range]
    if (convId) {
      clauses.push('conv_id = @convId')
      params.convId = convId
    }
    if (options.fromMe) clauses.push('is_mine = 1')
    else if (options.senderId) {
      clauses.push('sender_id = @senderId')
      params.senderId = options.senderId
    }
    const where = clauses.join(' AND ')
    const select = `SELECT id, conv_id AS convId, sender_id AS senderId, is_mine AS isMine,
                           kind, content, file_ref AS fileRef, ts, seq`
    const order = 'ORDER BY ts DESC, seq DESC, id DESC'
    const messages = "kind IN ('text', 'pk')"
    const attachments = "kind IN ('file', 'image')"
    const filesOnly = kind === 'image' || kind === 'file'
    const types = filesOnly ? `${attachments} AND kind = '${kind}'`
      : kind === 'message' ? messages : "kind IN ('text', 'image', 'file', 'pk')"
    const column = filesOnly ? fileNameSql : kind === 'message' ? 'content' : visibleTextSql
    const match = terms.length ? ` AND ${matchTerms(column, terms, params)}` : ''
    const page = (source: string) => this.statement(
      `${select} FROM ${source} WHERE ${where} AND ${types}${match} ${order} LIMIT @limit`
    ).all(params)

    let results: unknown[]
    if (convId || !terms.length || filesOnly || fromTs !== undefined || toTs !== undefined) {
      results = page('messages')
    } else {
      // 只在最近一段中找齐整页才可提前返回。稀疏命中时避免沿时间索引回表扫完整个库。
      results = page(`(SELECT * FROM messages WHERE ${range.join(' AND ')} ${order} LIMIT 512)`)
      if (results.length < limit) {
        // 附件独立匹配可见文件名，合并后统一分页。
        const text = `${select} FROM ${this.messageSource(terms, params)}
          WHERE ${matchTerms('content', terms, params)} AND ${messages} AND ${where}`
        const files = kind === 'message' ? '' : `UNION ALL ${select} FROM messages
          WHERE ${attachments} AND ${where} AND ${matchTerms(fileNameSql, terms, params)}`
        results = this.statement(`${text} ${files} ${order} LIMIT @limit`).all(params)
      }
    }
    const rows = results as Array<{
      id: string
      convId: string
      senderId: string
      isMine: number
      kind: 'text' | 'file' | 'image' | 'pk'
      content: string
      fileRef: string | null
      ts: number
      seq: number
    }>
    return rows.map((row) => {
      const title = titleOf(row.kind, row.content, row.fileRef)
      const fileRef = parseFileRef(row.fileRef)
      const hit: ConversationMessageHit = {
        msgId: row.id,
        convId: row.convId,
        senderId: row.senderId,
        isMine: row.isMine !== 0,
        kind: row.kind,
        title,
        snippet: excerpt(row.kind === 'text' ? row.content : title, terms),
        ts: row.ts,
        seq: row.seq
      }
      if (fileRef) hit.fileRef = fileRef
      return hit
    })
  }

  // 仅用连续汉字缩小候选，结果仍须逐词核对原文。高频词逐行按 id 回表更慢，
  // 只探测前 2049 个候选决定是否改用顺序扫描，不截断实际匹配或计数。
  private messageSource(terms: string[], params: Params): string {
    const fts = terms.filter(term => /^[㐀-䶿一-鿿豈-﫿]+$/u.test(term)).map(toFtsQuery).join(' AND ')
    if (!fts || this.statement(
      'SELECT 1 FROM messages_fts WHERE messages_fts MATCH @fts LIMIT 1 OFFSET 2048'
    ).get({ fts })) return 'messages NOT INDEXED'
    params.fts = fts
    return '(SELECT * FROM messages WHERE id IN (SELECT msg_id FROM messages_fts WHERE messages_fts MATCH @fts))'
  }

  private statement(sql: string): DatabaseT.Statement {
    const cached = this.statementCache.get(sql)
    if (cached) return cached
    const stmt = this.db.prepare(sql)
    if (this.statementCache.size >= 64) {
      const oldest = this.statementCache.keys().next()
      if (!oldest.done) this.statementCache.delete(oldest.value)
    }
    this.statementCache.set(sql, stmt)
    return stmt
  }
}

function titleOf(kind: 'text' | 'file' | 'image' | 'pk', content: string, fileRef: string | null): string {
  if (kind === 'text') return '文本消息'
  if (kind === 'pk') {
    const ref = parsePkRef(fileRef)
    return ref ? pkPreview(ref.game) : content || '[PK]'
  }
  const name = nameFromFileRef(fileRef)
  if (name) return name
  return content.replace(/^\[(文件|图片)\] ?/, '') || (kind === 'image' ? '图片' : '文件')
}

function nameFromFileRef(fileRef: string | null): string {
  if (!fileRef) return ''
  try {
    const parsed = JSON.parse(fileRef) as { name?: unknown }
    return typeof parsed.name === 'string' ? parsed.name : ''
  } catch {
    return ''
  }
}

function parseFileRef(fileRef: string | null): FileRefView | undefined {
  if (!fileRef) return undefined
  try {
    const parsed = JSON.parse(fileRef) as Partial<FileRefView>
    if (
      typeof parsed.transferId === 'string' &&
      typeof parsed.name === 'string' &&
      typeof parsed.size === 'number' &&
      typeof parsed.count === 'number' &&
      typeof parsed.dir === 'boolean'
    ) {
      const view: FileRefView = {
        transferId: parsed.transferId,
        name: parsed.name,
        size: parsed.size,
        count: parsed.count,
        dir: parsed.dir
      }
      const transferIds = Array.isArray(parsed.transferIds)
        ? parsed.transferIds.filter((id): id is string => typeof id === 'string')
        : []
      if (transferIds.length > 0) view.transferIds = transferIds
      return view
    }
    return undefined
  } catch {
    return undefined
  }
}
