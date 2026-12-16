import { messagePreview } from './msg-repo'
import { textPreview } from '../util/text-preview'
import type DatabaseT from 'better-sqlite3'
import type { ConversationView } from '../../shared/ipc'

const PREVIEW_CHARS = 120

export interface ConvRow {
  id: string
  type: string
  peer_or_group_id: string
  last_ts: number
  last_seq?: number | null
  unread: number
  pinned: number
  muted: number
  mentioned: number
  draft: string
  preview: string | null
  preview_kind?: string | null
  preview_ref?: string | null
}

/** 单聊会话 id 确定性生成：免查表、renderer 可直接反解 peerId */
export function singleConvId(peerId: string): string {
  return `single:${peerId}`
}

export function groupConvId(groupId: string): string {
  return `group:${groupId}`
}

/** 行 → 渲染层视图（chat / files / groups 服务共用） */
export function convRowToView(row: ConvRow): ConversationView {
  const content = row.preview_kind === 'text' ? textPreview(row.preview ?? '', PREVIEW_CHARS) : row.preview ?? ''
  // 会话摘要只携带展示必需字段，避免把图片表格文本等大字段广播给每个会话。
  const preview = row.preview_kind ? messagePreview({
    kind: row.preview_kind, content,
    file_ref: ['file', 'pk', 'system'].includes(row.preview_kind) ? row.preview_ref ?? null : null
  }) : undefined
  if (preview?.fileRef && preview.kind !== 'file') preview.fileRef = undefined
  return {
    id: row.id,
    type: row.type === 'group' ? 'group' : 'single',
    peerId: row.peer_or_group_id,
    lastTs: row.last_ts,
    lastSeq: row.last_seq ?? undefined,
    unread: row.unread,
    pinned: row.pinned !== 0,
    muted: row.muted !== 0,
    mentioned: row.mentioned !== 0,
    preview: content,
    ...(preview ? { previewMessage: { ...preview, fileRef: preview.fileRef ? { name: preview.fileRef.name, dir: preview.fileRef.dir } : undefined } } : {})
  }
}

export class ConvRepo {
  private readonly ensureStmt: DatabaseT.Statement
  private readonly ensureGroupStmt: DatabaseT.Statement
  private readonly bumpStmt: DatabaseT.Statement
  private readonly incUnreadStmt: DatabaseT.Statement
  private readonly markMentionedStmt: DatabaseT.Statement
  private readonly markReadStmt: DatabaseT.Statement
  private readonly pinStmt: DatabaseT.Statement
  private readonly muteStmt: DatabaseT.Statement
  private readonly removeStmt: DatabaseT.Statement
  private readonly unreadStmt: DatabaseT.Statement
  private readonly listStmt: DatabaseT.Statement
  private readonly getStmt: DatabaseT.Statement

  constructor(db: DatabaseT.Database) {
    this.ensureStmt = db.prepare(`
      INSERT OR IGNORE INTO conversations (id, type, peer_or_group_id, last_ts)
      VALUES (?, 'single', ?, 0)
    `)
    this.ensureGroupStmt = db.prepare(`
      INSERT OR IGNORE INTO conversations (id, type, peer_or_group_id, last_ts)
      VALUES (?, 'group', ?, 0)
    `)
    this.bumpStmt = db.prepare('UPDATE conversations SET last_ts = MAX(last_ts, ?) WHERE id = ?')
    this.incUnreadStmt = db.prepare('UPDATE conversations SET unread = unread + 1 WHERE id = ?')
    this.markMentionedStmt = db.prepare('UPDATE conversations SET mentioned = 1 WHERE id = ?')
    // 置读请求在 IPC 中排队时可能又收到消息。只有仍在会话末尾才一起清除未读与提及。
    this.markReadStmt = db.prepare(`
      UPDATE conversations SET unread = 0, mentioned = 0
      WHERE id = @convId AND (unread <> 0 OR mentioned <> 0)
        AND (@lastSeq IS NULL OR @lastSeq = (SELECT MAX(seq) FROM messages WHERE conv_id = @convId))
    `)
    this.pinStmt = db.prepare('UPDATE conversations SET pinned = ? WHERE id = ?')
    this.muteStmt = db.prepare('UPDATE conversations SET muted = ? WHERE id = ?')
    this.removeStmt = db.prepare('DELETE FROM conversations WHERE id = ?')
    // 列表和单会话只取纯文本摘要，多取一个码点判断省略号。原文与格式由消息页单独读取。
    const withPreview = `
      SELECT c.*, m.seq AS last_seq,
        CASE WHEN m.kind = 'text' THEN substr(m.content, 1, ${PREVIEW_CHARS + 1}) ELSE m.content END AS preview,
        m.kind AS preview_kind,
        CASE WHEN m.kind IN ('file', 'pk', 'system') THEN m.file_ref END AS preview_ref
      FROM conversations c LEFT JOIN messages m ON m.id = (
        SELECT latest.id FROM messages latest WHERE latest.conv_id = c.id ORDER BY latest.seq DESC LIMIT 1
      )
    `
    this.unreadStmt = db.prepare('SELECT id, unread FROM conversations WHERE unread > 0')
    this.listStmt = db.prepare(`${withPreview} ORDER BY c.pinned DESC, c.last_ts DESC`)
    this.getStmt = db.prepare(`${withPreview} WHERE c.id = ?`)
  }

  ensureSingle(peerId: string): string {
    const id = singleConvId(peerId)
    this.ensureStmt.run(id, peerId)
    return id
  }

  ensureGroup(groupId: string): string {
    const id = groupConvId(groupId)
    this.ensureGroupStmt.run(id, groupId)
    return id
  }

  bump(convId: string, ts: number): void {
    this.bumpStmt.run(ts, convId)
  }

  incUnread(convId: string): void {
    this.incUnreadStmt.run(convId)
  }

  markMentioned(convId: string): void {
    this.markMentionedStmt.run(convId)
  }

  markRead(convId: string, lastSeq?: number): boolean {
    return this.markReadStmt.run({ convId, lastSeq: lastSeq ?? null }).changes > 0
  }

  setPinned(convId: string, pinned: boolean): void {
    this.pinStmt.run(pinned ? 1 : 0, convId)
  }

  setMuted(convId: string, muted: boolean): void {
    this.muteStmt.run(muted ? 1 : 0, convId)
  }

  remove(convId: string): void {
    this.removeStmt.run(convId)
  }

  unreadCounts(): Map<string, number> {
    const rows = this.unreadStmt.all() as Pick<ConvRow, 'id' | 'unread'>[]
    return new Map(rows.map(row => [row.id, row.unread]))
  }

  list(): ConvRow[] {
    return this.listStmt.all() as ConvRow[]
  }

  get(convId: string): ConvRow | undefined {
    return this.getStmt.get(convId) as ConvRow | undefined
  }
}
