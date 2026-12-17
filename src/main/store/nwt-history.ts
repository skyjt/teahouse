import { isIPv4 } from 'node:net'
import type { Statement } from 'better-sqlite3'
import type { ConversationMessageHit, ConversationSearchOptions } from '../../shared/ipc'
import { IMAGE_FILE_EXTENSIONS } from '../../shared/media'
import { searchTerms } from '../../shared/search-terms'
import type { AppDatabase } from './db'
import { nwtInboxTimeV23 } from './migrations'
import { excerpt, matchTerms } from './search-text'
import {
  isNwtGroup,
  nwtCaptureId,
  nwtKey,
  nwtMessageKey,
  type NwtChatSetting,
  type NwtContact,
  type NwtHistoryEntry,
  type NwtHistoryPage,
  type NwtMessage,
  type NwtMode
} from '../../shared/nwt'

type Row = { seq: number; payload: string }
type Media = { bytes: Buffer; mime: string }
const openFileStates = new Set(['offered', 'waiting', 'saving', 'declining', 'failed'])
const isTransient = (m: NwtMessage) =>
  m.state === 'pending' ||
  openFileStates.has(m.file?.state ?? '') ||
  m.parts?.some((p) => p.kind === 'image' && p.state === 'loading')
const parse = (row: Row): NwtMessage => JSON.parse(row.payload)
const digestOf = (key: string) => key.slice(33)
const validKey = /^[0-9a-f]{32}\/[0-9a-f]{32}$/

// 图文消息按气泡顺序取可见文字，保留分隔，避免跨图片拼出不存在的词。
const visibleText = `CASE
  WHEN json_extract(payload, '$.notice') IN ('nudge', 'outgoing-nudge', 'protected') THEN NULL
  WHEN json_array_length(payload, '$.parts') > 0 THEN (
    SELECT group_concat(json_extract(part.value, '$.text'), ' ')
    FROM json_each(payload, '$.parts') part WHERE json_extract(part.value, '$.kind') = 'text'
  )
  ELSE json_extract(payload, '$.text')
END`
const fileName = "json_extract(payload, '$.file.name')"

type InboxPeer = { mode: NwtMode; key: string; name: string }
type NwtInboxRow = InboxPeer & { count: number; group?: string; author?: string }
type InboxFilter = {
  keyword?: string
  kind?: 'text' | 'image' | 'file'
  mode?: NwtMode
  scope?: 'direct' | 'group'
  direction?: 'received' | 'sent'
  unread?: boolean
  unreadTotal?: boolean
  sender?: string
}
const profileName = `CASE WHEN json_valid(c.profile) THEN
  CASE WHEN json_type(c.profile,'$.name')='text' THEN nullif(trim(json_extract(c.profile,'$.name')), '') END
END`
const senderName = `CASE WHEN json_type(payload,'$.sender')='text' THEN nullif(trim(json_extract(payload,'$.sender')), '') END`
const incomingRecord = `id<>'' AND json_type(payload,'$.at')='integer' AND json_extract(payload,'$.state')='received'
  AND json_extract(payload,'$.notice') IS NOT 'native-recall-request'`
// 兼容模式用普通附件发送图片。图文混排按一条消息计数，不能按图片张数展开。
const hasImage = `(EXISTS (
  SELECT 1 FROM json_each(payload,'$.parts') part WHERE json_extract(part.value,'$.kind')='image'
) OR ${IMAGE_FILE_EXTENSIONS.map(ext => `${fileName} LIKE '%${ext}'`).join(' OR ')})`

function isDirectPeer({ mode, key }: InboxPeer): boolean {
  return (mode === 'native' || mode === 'ipmsg') && (isIPv4(key) || (mode === 'native' && /^nwt:[0-9a-f]{32}$/.test(key)))
}

// 群聊只接受有本机群资料的原生会话，排除页和统计共用同一范围。
const knownGroup = `c.mode='native' AND c.key GLOB 'group:*' AND CASE WHEN json_valid(c.profile) THEN
  json_extract(c.profile,'$.kind')='group' AND c.key='group:'||json_extract(c.profile,'$.id') END`

/** 排除页按需列出两种模式的私聊和原生群。先用会话索引去重，只有缺少姓名才倒查实收记录。 */
export function nwtInboxContacts(db: AppDatabase): { id: string; name: string }[] {
  const rows = db.prepare<[], InboxPeer>(`
    WITH history AS (
      SELECT DISTINCT mode, conversation AS key FROM nwt_messages WHERE conversation NOT GLOB 'group:*'
    )
    SELECT h.mode, h.key, coalesce(${profileName}, (
      SELECT ${senderName} AS sender FROM nwt_messages
      WHERE mode=h.mode AND conversation=h.key AND received=1
        AND CASE WHEN json_valid(payload) THEN ${incomingRecord} AND sender IS NOT NULL END
      ORDER BY seq DESC LIMIT 1
    ), '') AS name
    FROM history h LEFT JOIN nwt_contacts c ON c.mode=h.mode AND c.key=h.key
    UNION ALL
    SELECT c.mode, c.key, coalesce(${profileName}, '') FROM nwt_contacts c WHERE ${knownGroup}
      AND EXISTS (SELECT 1 FROM nwt_messages WHERE mode=c.mode AND conversation=c.key)
  `).all()
  return rows.filter(row => row.key.startsWith('group:') || isDirectPeer(row))
    .map(({ mode, key, name }) => ({ id: nwtCaptureId(mode, key), name }))
}

// 按联系人游标和入库序号核对未读，不能按消息时间推测是否读过。
// 已隐藏会话只从未读角标移除，仍属于完整的收发历史。
export function nwtInbox(db: AppDatabase, start: number, end: number, filter: InboxFilter = {}): NwtInboxRow[] {
  const group = filter.scope === 'group'
  const sent = filter.direction === 'sent'
  const unread = filter.unread || filter.unreadTotal
  if ((sent && unread) || (group && filter.mode === 'ipmsg')) throw new Error('parameters')
  const params: Record<string, string | number> = {}
  const where = [
    sent ? 'received=0' : 'received=1',
    group ? "conversation GLOB 'group:*' AND nwt_messages.mode='native'" : "conversation NOT GLOB 'group:*'"
  ]
  if (filter.mode) {
    params.mode = filter.mode
    where.push('nwt_messages.mode=@mode')
  }
  if (unread) where.push('reader.hidden=0 AND seq>reader.read_seq')
  if (!filter.unreadTotal) {
    Object.assign(params, { start, end })
    where.push(`${nwtInboxTimeV23} >= @start AND ${nwtInboxTimeV23} < @end`)
  }
  const badge = filter.unreadTotal && !filter.kind && !filter.keyword && !(group && filter.sender)
  const byAuthor = group && !sent && (!filter.unreadTotal || !!filter.sender)
  const outgoingRecord = `id<>'' AND json_type(payload,'$.at')='integer'
    AND json_extract(payload,'$.state') IN ('sent','acknowledged') AND json_extract(payload,'$.notice') IS NULL`
  if (!badge) where.push(`CASE WHEN json_valid(payload) THEN ${sent ? outgoingRecord : incomingRecord} END`)

  const conditions: string[] = []
  if (filter.kind === 'image') conditions.push(hasImage)
  if (filter.kind === 'file') conditions.push(`${fileName} IS NOT NULL`)
  if (filter.kind === 'text') conditions.push(`${fileName} IS NULL AND ${visibleText} <> ''`)
  if (filter.keyword) {
    conditions.push(matchTerms(`coalesce(${fileName}, ${visibleText})`, [filter.keyword], params))
  }
  // 只筛选计数，缺档的无署名文件仍可沿用同一时段其他实收消息的署名。
  // 群内优先用发言人 UID 分开同名成员，不能把群资料里的群名当成发言人。
  const author = `coalesce('nwt:'||nullif(json_extract(payload,'$.senderUid'),''),conversation||':'||coalesce(${senderName},''))`
  // 全部未读从各会话的游标向后查，避免扫描已读历史。有日期时保留时间索引。
  const source = filter.unreadTotal ? 'nwt_contacts reader CROSS JOIN nwt_messages'
    : unread ? 'nwt_messages JOIN nwt_contacts reader' : 'nwt_messages'
  if (unread) where.push('reader.mode=nwt_messages.mode AND reader.key=conversation')
  const rows = db.prepare<typeof params, NwtInboxRow>(`
    WITH records AS (
      SELECT nwt_messages.mode, conversation AS key, seq, ${badge ? 'NULL' : nwtInboxTimeV23} AS at,
        ${sent || badge ? 'NULL' : senderName} AS sender, ${byAuthor ? author : 'NULL'} AS author,
        ${conditions.join(' AND ') || '1'} AS matched
      FROM ${source} WHERE ${where.join(' AND ')}
    ), ranked AS (
      SELECT mode, key, sender, author, row_number() OVER peer AS position, count(*) FILTER (WHERE matched) OVER peer AS count
      FROM records WINDOW peer AS (
        PARTITION BY mode,key,author ORDER BY sender IS NULL, at DESC, seq DESC
        ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
      )
    )
    SELECT r.mode, r.key, r.count, ${byAuthor ? "coalesce(r.sender, '')" : `coalesce(${profileName}, r.sender, '')`} AS name
      ${group ? `, coalesce(${profileName}, '') AS "group"` : ''}${byAuthor ? ', r.author' : ''}
    FROM ranked r LEFT JOIN nwt_contacts c ON c.mode=r.mode AND c.key=r.key
    WHERE r.position=1 AND r.count>0 ${group ? 'AND ' + knownGroup : ''}
  `).all(params)
  return group ? rows : rows.filter(isDirectPeer)
}

/** The protocol sessions keep a short working set. History and read cursors belong to the user profile. */
export class NwtHistory {
  revision = 0
  failed = false
  private baseRevision = 0
  private revisions = new Map<string, number>()
  private editRevisions = new Map<string, number>()
  private entries?: NwtHistoryEntry[]
  private unreadTotal?: number
  private profiles = new Map<string, string>()
  private statements = new Map<string, Statement<unknown[]>>()

  constructor(
    private db: AppDatabase,
    readonly mode: NwtMode,
    private readonly onIncoming?: (mode: NwtMode, message: NwtMessage) => void
  ) {}

  recoverInterrupted(): void {
    this.io(undefined, () =>
      this.db.transaction(() => {
        for (const row of this.sql('SELECT seq,payload FROM nwt_messages WHERE mode=? AND transient=1').all(
          this.mode
        ) as Row[]) {
          const m = parse(row)
          if (m.state === 'pending') m.state = 'unconfirmed'
          if (m.file && openFileStates.has(m.file.state)) m.file.state = 'expired'
          for (const p of m.parts ?? []) {
            if (p.kind !== 'image' || p.state !== 'loading') continue
            if (this.hasMedia(p.key)) p.state = 'ready'
            else {
              p.state = 'failed'
              p.reason = 'transfer'
            }
          }
          this.update(m)
        }
      })()
    )
  }

  private sql(query: string) {
    let statement = this.statements.get(query)
    if (!statement) {
      statement = this.db.prepare<unknown[]>(query)
      this.statements.set(query, statement)
    }
    return statement
  }

  private io<T>(fallback: T, run: () => T): T {
    try {
      return run()
    } catch (err) {
      if (!this.failed) console.error('[store] 内网通聊天记录读写失败', (err as NodeJS.ErrnoException).code)
      this.failed = true
      return fallback
    }
  }

  invalidate(): void {
    this.unreadTotal = undefined
    this.profiles.clear()
    this.revisions.clear()
    this.editRevisions.clear()
    this.entries = undefined
    this.baseRevision = ++this.revision
  }

  private changed(key: string, change: 'append' | 'edit'): void {
    this.entries = undefined
    this.revisions.set(key, ++this.revision)
    if (change === 'edit') this.editRevisions.set(key, this.revision)
  }

  contact(contact: NwtContact, opened = false): void {
    const key = nwtKey(contact)
    // Persist confirmed identity and capabilities. Presence must always be re-established.
    const profile: NwtContact = { ...contact, online: false, seen: 0 }
    if (isNwtGroup(profile)) {
      delete profile.offlineMembers
    } else {
      delete profile.profilePending
      delete profile.presencePending
      delete profile.chatConnected
      delete profile.supportsDirectFile
      delete profile.nativeOnly
    }
    const signature = JSON.stringify(profile)
    if (!opened && this.profiles.get(key) === signature) return
    const json = JSON.stringify({ ...profile, seen: contact.seen })
    this.io(undefined, () => {
      const time = opened ? Date.now() : 0
      const result = this.sql(
        `INSERT INTO nwt_contacts(mode,key,profile,opened) VALUES(?,?,?,?)
        ON CONFLICT(mode,key) DO UPDATE SET profile=excluded.profile, opened=max(nwt_contacts.opened,excluded.opened),
          hidden=CASE WHEN excluded.opened>0 THEN 0 ELSE nwt_contacts.hidden END
        WHERE profile<>excluded.profile OR opened<excluded.opened OR (excluded.opened>0 AND hidden<>0)`
      ).run(this.mode, key, json, time)
      this.profiles.set(key, signature)
      if (result.changes) {
        if (opened) this.unreadTotal = undefined
        this.entries = undefined
        this.revision++
      }
    })
  }

  findContact(key: string): NwtContact | undefined {
    return this.io(undefined, () => {
      const row = this.sql('SELECT profile FROM nwt_contacts WHERE mode=? AND key=?').get(this.mode, key) as
        | { profile: string }
        | undefined
      return row && JSON.parse(row.profile)
    })
  }

  setChatSetting(key: string, setting: NwtChatSetting, enabled: boolean): boolean {
    return this.io(false, () => {
      const changed = this.sql(`UPDATE nwt_contacts SET ${setting}=? WHERE mode=? AND key=?`)
        .run(Number(enabled), this.mode, key).changes
      if (changed) {
        if (setting === 'hidden') this.unreadTotal = undefined
        this.entries = undefined
        this.revision++
      }
      return changed > 0
    })
  }

  isMuted(key: string): boolean {
    return this.io(false, () => !!this.sql('SELECT 1 FROM nwt_contacts WHERE mode=? AND key=? AND muted=1').get(this.mode, key))
  }

  add(m: NwtMessage, live = true): void {
    const inserted = this.io(false, () =>
      this.db.transaction(() => {
        const result = this.sql(
          `INSERT INTO nwt_messages(mode,conversation,id,received,transient,payload) VALUES(?,?,?,?,?,?)
        ON CONFLICT(mode,id) DO NOTHING`
        ).run(
          this.mode,
          nwtMessageKey(m),
          m.id,
          Number(m.state === 'received'),
          Number(!!isTransient(m)),
          JSON.stringify(m)
        )
        if (!result.changes) return false
        if (live && m.state === 'received') {
          this.sql('UPDATE nwt_contacts SET hidden=0 WHERE mode=? AND key=? AND hidden=1').run(this.mode, nwtMessageKey(m))
        }
        for (const [i, p] of (m.parts ?? []).entries()) {
          if (p.kind === 'image' && p.viewerId)
            this.sql('INSERT INTO nwt_images(viewer_id,seq,position,key) VALUES(?,?,?,?)').run(
              p.viewerId,
              result.lastInsertRowid,
              i,
              p.key
            )
        }
        this.changed(nwtMessageKey(m), 'append')
        return true
      })()
    )
    // 仅新入库的实收消息触发提醒。导入、重传和图片/文件状态更新均不重复提醒。
    if (inserted && m.state === 'received') {
      this.unreadTotal = undefined
      if (live) this.onIncoming?.(this.mode, m)
    }
  }

  update(m: NwtMessage, savedPath?: string): void {
    this.io(undefined, () => {
      const { changes } = this.sql(
        'UPDATE nwt_messages SET transient=?,payload=?,local_path=coalesce(?,local_path) WHERE mode=? AND id=?'
      ).run(
        Number(!!isTransient(m)),
        JSON.stringify(m),
        m.state === 'received' && m.file?.state === 'saved' ? savedPath ?? null : null,
        this.mode,
        m.id
      )
      if (changes) this.changed(nwtMessageKey(m), 'edit')
    })
  }

  get(id: string): NwtMessage | undefined {
    return this.io(undefined, () => {
      const row = this.sql('SELECT payload FROM nwt_messages WHERE mode=? AND id=?').get(this.mode, id) as
        | Row
        | undefined
      return row && parse(row)
    })
  }

  savedFile(id: string): { name: string; size: number; path: string | null } | undefined {
    return this.io(undefined, () => {
      const row = this.sql("SELECT payload,local_path FROM nwt_messages WHERE mode=? AND id=? AND received=1")
        .get(this.mode, id) as { payload: string; local_path: string | null } | undefined
      if (!row) return
      const { file } = JSON.parse(row.payload) as NwtMessage
      if (file?.state === 'saved') return { name: file.name, size: file.size, path: row.local_path }
    })
  }

  locateSavedFile(id: string, path: string): boolean {
    return this.io(false, () => !!this.sql(`UPDATE nwt_messages SET local_path=?
      WHERE mode=? AND id=? AND received=1 AND json_extract(payload,'$.file.state')='saved'`).run(path, this.mode, id).changes)
  }

  remove(id: string): void {
    this.io(undefined, () => {
      const m = this.get(id)
      this.sql('DELETE FROM nwt_messages WHERE mode=? AND id=?').run(this.mode, id)
      if (m?.state === 'received') this.unreadTotal = undefined
      if (m) this.changed(nwtMessageKey(m), 'edit')
    })
  }

  markRead(key: string, id: string): void {
    this.io(undefined, () => {
      const row = this.sql(
        'SELECT seq FROM nwt_messages WHERE mode=? AND conversation=? AND id=? AND received=1'
      ).get(this.mode, key, id) as { seq: number } | undefined
      if (
        row &&
        this.sql('UPDATE nwt_contacts SET read_seq=? WHERE mode=? AND key=? AND read_seq<?').run(
          row.seq,
          this.mode,
          key,
          row.seq
        ).changes
      ) {
        this.unreadTotal = undefined
        this.entries = undefined
        this.revision++
      }
    })
  }

  /** 后台窗口暂停拉取会话列表。直接用未读索引统计，避免传输进度、在线状态变化时重读消息。 */
  unreadCount(): number {
    if (this.unreadTotal !== undefined) return this.unreadTotal
    return this.io(0, () => {
      const row = this.sql(`
        SELECT sum((SELECT count(*) FROM nwt_messages
          WHERE mode=c.mode AND conversation=c.key AND received=1 AND seq>c.read_seq)) AS total
        FROM nwt_contacts c WHERE c.mode=? AND c.hidden=0
      `).get(this.mode) as { total: number | null }
      return (this.unreadTotal = row.total ?? 0)
    })
  }

  list(): NwtHistoryEntry[] {
    if (this.entries) return this.entries
    return this.io([], () => {
      const rows = this.sql(
        `SELECT c.key,c.profile,c.opened,c.pinned,c.muted,c.hidden,
        (SELECT payload FROM nwt_messages WHERE mode=c.mode AND conversation=c.key ORDER BY seq DESC LIMIT 1) AS last,
        (SELECT id FROM nwt_messages WHERE mode=c.mode AND conversation=c.key AND received=1 ORDER BY seq DESC LIMIT 1) AS incoming,
        (SELECT count(*) FROM nwt_messages WHERE mode=c.mode AND conversation=c.key AND received=1 AND seq>c.read_seq) AS unread
        FROM nwt_contacts c WHERE mode=?`
      ).all(this.mode) as {
        key: string
        profile: string
        opened: number
        pinned: number
        muted: number
        hidden: number
        last: string | null
        incoming: string | null
        unread: number
      }[]
      return (this.entries = rows.map((r) => ({
        revision: this.revisions.get(r.key) ?? this.baseRevision,
        editRevision: this.editRevisions.get(r.key) ?? this.baseRevision,
        contact: JSON.parse(r.profile),
        opened: r.opened,
        ...(r.pinned ? { pinned: true } : {}),
        ...(r.muted ? { muted: true } : {}),
        ...(r.hidden ? { hidden: true } : {}),
        unread: r.unread,
        ...(r.last ? { last: JSON.parse(r.last) } : {}),
        ...(r.incoming ? { lastReceivedId: r.incoming } : {})
      })))
    })
  }

  page(key: string, before: number | null): NwtHistoryPage {
    return this.io({ messages: [], before: null }, () => this.beforePage(key, before ?? Number.MAX_SAFE_INTEGER, 60))
  }

  private beforePage(key: string, before: number, limit: number): NwtHistoryPage {
    const rows = this.sql(
      'SELECT seq,payload FROM nwt_messages WHERE mode=? AND conversation=? AND seq<? ORDER BY seq DESC LIMIT ?'
    ).all(this.mode, key, before, limit + 1) as Row[]
    const more = rows.length > limit
    if (more) rows.pop()
    return { before: more ? rows[rows.length - 1].seq : null, messages: rows.reverse().map(parse) }
  }

  // 搜索与定位直接上报读取错误，让界面区分读取失败、无匹配和消息已移除。
  search(options: ConversationSearchOptions): ConversationMessageHit[] {
    const { convId, kind, limit = 50 } = options
    if (!convId || (kind !== 'all' && kind !== 'message' && kind !== 'file')) throw new Error('invalid-nwt-search')
    const terms = searchTerms(options.query)
    const params: Record<string, string | number> = {
      mode: this.mode, convId, before: options.before?.seq ?? Number.MAX_SAFE_INTEGER,
      limit: Number.isInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 50
    }
    const display = kind === 'file' ? fileName : kind === 'message' ? visibleText : `coalesce(${fileName}, ${visibleText})`
    // 原文未命中时，用固定 GLOB 快速检查反斜线（在 GLOB 中是普通字符）。
    // 含转义的 JSON 可能藏有关键词，仍须解码并核对可见内容。
    const candidates = terms.length ? `AND ((${matchTerms('payload', terms, params)}) OR payload GLOB '*\\*')` : ''
    const match = terms.length ? matchTerms('visible', terms, params) : "visible <> ''"
    const rows = this.db.prepare(`
      SELECT seq, payload, ${display} AS visible FROM nwt_messages
      WHERE mode = @mode AND conversation = @convId AND seq < @before
        ${candidates}
        ${kind === 'message' ? `AND ${fileName} IS NULL` : ''}
        AND ${match}
      ORDER BY seq DESC LIMIT @limit
    `).all(params) as (Row & { visible: string })[]
    return rows.map(row => {
      const m = parse(row)
      const isMine = m.state !== 'received'
      return {
        msgId: m.id, convId, isMine, ts: m.at, seq: row.seq,
        senderId: isMine ? '' : m.senderUid ?? convId,
        ...(!isMine && convId.startsWith('group:') && m.sender ? { senderName: m.sender } : {}),
        kind: m.file ? 'file' : 'text',
        title: m.file ? row.visible : '文本消息',
        snippet: excerpt(row.visible, terms)
      }
    })
  }

  context(key: string, msgId: string): NwtHistoryPage | undefined {
    const target = this.sql(
      'SELECT seq,payload FROM nwt_messages WHERE mode=? AND conversation=? AND id=?'
    ).get(this.mode, key, msgId) as Row | undefined
    if (!target) return
    const page = this.beforePage(key, target.seq, 25)
    const later = this.sql(
      'SELECT seq,payload FROM nwt_messages WHERE mode=? AND conversation=? AND seq>? ORDER BY seq LIMIT 25'
    ).all(this.mode, key, target.seq) as Row[]
    page.messages.push(parse(target), ...later.map(parse))
    return page
  }

  hasMedia(key: string): boolean {
    return (
      validKey.test(key) &&
      this.io(false, () => !!this.sql('SELECT 1 FROM nwt_media WHERE digest=?').get(digestOf(key)))
    )
  }

  storeMedia(digest: string, bytes: Buffer, mime: string, avatar = false): boolean {
    return this.io(false, () => {
      if (this.sql('SELECT 1 FROM nwt_media WHERE digest=? AND (?=0 OR avatar=1)').get(digest, Number(avatar))) return true
      this.sql(
        `INSERT INTO nwt_media(digest,mime,bytes,avatar) VALUES(?,?,?,?)
        ON CONFLICT(digest) DO UPDATE SET avatar=1 WHERE excluded.avatar=1 AND nwt_media.avatar=0`
      ).run(digest, mime, bytes, Number(avatar))
      return true
    })
  }

  media(digest: string, avatarOnly = false): Media | undefined {
    return this.io(
      undefined,
      () =>
        this.sql('SELECT mime,bytes FROM nwt_media WHERE digest=?' + (avatarOnly ? ' AND avatar=1' : '')).get(
          digest
        ) as Media | undefined
    )
  }

  image(key: string): Media | undefined {
    if (!validKey.test(key)) return
    return this.io(
      undefined,
      () =>
        this.sql(
          `SELECT b.mime,b.bytes FROM nwt_images i JOIN nwt_messages m ON m.seq=i.seq
      JOIN nwt_media b ON b.digest=substr(i.key,34) WHERE i.key=? AND m.mode=? LIMIT 1`
        ).get(key, this.mode) as Media | undefined
    )
  }

  imageMessages(key: string): NwtMessage[] {
    return this.io([], () =>
      (
        this.sql(
          `SELECT DISTINCT m.seq,m.payload FROM nwt_images i JOIN nwt_messages m ON m.seq=i.seq
      WHERE i.key=? AND m.mode=?`
        ).all(key, this.mode) as Row[]
      ).map(parse)
    )
  }

  viewer(viewerId: string): (Media & { conversation: string }) | undefined {
    return this.io(
      undefined,
      () =>
        this.sql(
          `SELECT b.bytes,b.mime,m.conversation FROM nwt_images i JOIN nwt_messages m ON m.seq=i.seq
      JOIN nwt_media b ON b.digest=substr(i.key,34) WHERE i.viewer_id=? AND m.mode=?`
        ).get(viewerId, this.mode) as (Media & { conversation: string }) | undefined
    )
  }

  neighbors(viewerId: string, conversation: string) {
    return this.io({ previous: null, next: null } as { previous: string | null; next: string | null }, () => {
      const current = this.sql('SELECT seq,position FROM nwt_images WHERE viewer_id=?').get(viewerId) as
        | { seq: number; position: number }
        | undefined
      const adjacent = (next: boolean) => {
        if (!current) return null
        const op = next ? '>' : '<',
          order = next ? 'ASC' : 'DESC'
        const row = this.sql(
          `SELECT i.viewer_id FROM nwt_messages m JOIN nwt_images i ON i.seq=m.seq
          JOIN nwt_media b ON b.digest=substr(i.key,34) WHERE m.mode=? AND m.conversation=? AND (m.seq,i.position) ${op} (?,?)
          ORDER BY m.seq ${order},i.position ${order} LIMIT 1`
        ).get(this.mode, conversation, current.seq, current.position) as { viewer_id: string } | undefined
        return row?.viewer_id ?? null
      }
      return { previous: adjacent(false), next: adjacent(true) }
    })
  }
}
