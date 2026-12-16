import { storedMentionLinks, type GroupMentionLink } from '../../shared/group-mentions'
import { parseSystemMessage, screenRecordText } from '../../i18n/messages'
import { formatTemplate } from '../../i18n'
import { parseScreenRecord, type ScreenRecord } from '../../shared/remote-view'
import type DatabaseT from 'better-sqlite3'
import type { FileRefView, MessageView, PkRefView } from '../../shared/ipc'
import { parsePkRef } from '../../shared/pk'
import { toFtsTokens } from './fts'

export interface MsgRow {
  id: string
  conv_id: string
  sender_id: string
  is_mine: number
  kind: string
  content: string
  file_ref: string | null
  ts: number
  seq: number
  status: string
  reply_to?: string | null
}

export interface NewMessage {
  id: string
  convId: string
  senderId: string
  isMine: boolean
  kind: 'text' | 'file' | 'image' | 'sticker' | 'system' | 'pk'
  content: string
  /** 按消息类型保存附件、系统提示或群提及等元数据的 JSON */
  fileRef?: string
  ts: number
  status: MessageView['status']
  /** 单聊或群聊文本引用的源消息 ID，原文和发送者在所属会话内解析 */
  replyTo?: string
}

/** 文本沿用同一份可选元数据，保留群提及和备份兼容性，普通文本仍然不写 file_ref。 */
export function textMetadata(format?: 'markdown', mentionLinks?: GroupMentionLink[]): string | undefined {
  if (!format && !mentionLinks?.length) return
  return JSON.stringify({ format, mentionLinks: mentionLinks?.length ? mentionLinks : undefined })
}

/** 行 → 渲染层视图（chat 与 files 服务共用） */
export function msgRowToView(row: MsgRow): MessageView {
  return {
    id: row.id,
    convId: row.conv_id,
    senderId: row.sender_id,
    isMine: row.is_mine !== 0,
    ...messagePreview(row),
    ts: row.ts,
    seq: row.seq,
    status: row.status as MessageView['status'],
    replyTo: row.reply_to || undefined
  }
}

export function messagePreview(row: Pick<MsgRow, 'kind' | 'content' | 'file_ref'>): Pick<MessageView, 'kind' | 'text' | 'fileRef' | 'pkRef' | 'systemRef' | 'screenRef' | 'mentionLinks' | 'format'> {
  let fileRef: FileRefView | undefined
  let mentionLinks: GroupMentionLink[] | undefined
  let format: 'markdown' | undefined
  let pkRef: PkRefView | undefined
  if (row.kind === 'pk') {
    pkRef = parsePkRef(row.file_ref) ?? undefined
  } else if (row.file_ref) {
    try {
      const parsed = JSON.parse(row.file_ref) as (FileRefView & { mentionLinks?: unknown; format?: unknown }) | null
      if (row.kind === 'text') {
        mentionLinks = storedMentionLinks(row.content, parsed?.mentionLinks)
        if (parsed?.format === 'markdown') format = 'markdown'
      }
      if (parsed && typeof parsed.transferId === 'string') fileRef = parsed
    } catch {
      fileRef = undefined
    }
  }
  const systemRef = row.kind === 'system' ? parseSystemMessage(row.file_ref) : undefined
  const screenRef = row.kind === 'system' ? parseScreenRecord(row.file_ref) : undefined
  return {
    kind:
      row.kind === 'file' ||
      row.kind === 'image' ||
      row.kind === 'sticker' ||
      row.kind === 'system' ||
      row.kind === 'pk'
        ? (row.kind as MessageView['kind'])
        : 'text',
    text: row.content,
    fileRef,
    pkRef,
    ...(format ? { format } : {}),
    ...(mentionLinks ? { mentionLinks } : {}),
    ...(screenRef ? { screenRef } : {}),
    ...(systemRef ? { systemRef } : {})
  }
}

export class MsgRepo {
  readonly insert: (msg: NewMessage) => boolean
  readonly recall: (msgId: string) => boolean
  readonly deleteByConv: (convId: string) => void
  private readonly insertStmt: DatabaseT.Statement
  private readonly insertFtsStmt: DatabaseT.Statement
  private readonly nextSeqStmt: DatabaseT.Statement
  private readonly pageStmt: DatabaseT.Statement
  private readonly pageFirstStmt: DatabaseT.Statement
  private readonly imagePreviousStmt: DatabaseT.Statement
  private readonly imageNextStmt: DatabaseT.Statement
  private readonly aroundStmt: DatabaseT.Statement
  private readonly statusStmt: DatabaseT.Statement
  private readonly recallStmt: DatabaseT.Statement
  private readonly deleteFtsStmt: DatabaseT.Statement
  private readonly deleteFtsByConvStmt: DatabaseT.Statement
  private readonly deleteByConvStmt: DatabaseT.Statement
  private readonly getStmt: DatabaseT.Statement
  private readonly resetSendingStmt: DatabaseT.Statement
  private readonly screenUpdateStmt: DatabaseT.Statement
  private readonly unfinishedScreensStmt: DatabaseT.Statement

  constructor(db: DatabaseT.Database) {
    this.insertStmt = db.prepare(`
      INSERT OR IGNORE INTO messages (id, conv_id, sender_id, is_mine, kind, content, file_ref, ts, seq, status, reply_to)
      VALUES (@id, @convId, @senderId, @isMine, @kind, @content, @fileRef, @ts, @seq, @status, @replyTo)
    `)
    this.insertFtsStmt = db.prepare('INSERT INTO messages_fts (msg_id, text) VALUES (?, ?)')
    this.nextSeqStmt = db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM messages')
    this.pageStmt = db.prepare(
      'SELECT * FROM messages WHERE conv_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?'
    )
    this.pageFirstStmt = db.prepare(
      'SELECT * FROM messages WHERE conv_id = ? ORDER BY seq DESC LIMIT ?'
    )
    this.imagePreviousStmt = db.prepare(`
      SELECT * FROM messages WHERE conv_id = ? AND seq < ?
        AND kind = 'image' AND status <> 'recalled' AND file_ref IS NOT NULL
      ORDER BY seq DESC LIMIT ?
    `)
    this.imageNextStmt = db.prepare(`
      SELECT * FROM messages WHERE conv_id = ? AND seq > ?
        AND kind = 'image' AND status <> 'recalled' AND file_ref IS NOT NULL
      ORDER BY seq ASC LIMIT ?
    `)
    this.aroundStmt = db.prepare(
      `WITH earlier AS (
         SELECT * FROM messages WHERE conv_id = @convId AND seq < @seq ORDER BY seq DESC, id DESC LIMIT @radius
       ), later AS (
         SELECT * FROM messages WHERE conv_id = @convId AND seq > @seq ORDER BY seq, id LIMIT @radius
       )
       SELECT * FROM earlier UNION ALL SELECT * FROM messages WHERE conv_id = @convId AND seq = @seq
       UNION ALL SELECT * FROM later ORDER BY seq, id`
    )
    this.statusStmt = db.prepare('UPDATE messages SET status = ? WHERE id = ?')
    this.recallStmt = db.prepare(
      "UPDATE messages SET status = 'recalled', content = '', file_ref = NULL WHERE id = ?"
    )
    this.deleteFtsStmt = db.prepare('DELETE FROM messages_fts WHERE msg_id = ?')
    this.deleteFtsByConvStmt = db.prepare(
      'DELETE FROM messages_fts WHERE msg_id IN (SELECT id FROM messages WHERE conv_id = ?)'
    )
    this.deleteByConvStmt = db.prepare('DELETE FROM messages WHERE conv_id = ?')
    this.getStmt = db.prepare('SELECT * FROM messages WHERE id = ?')
    // 启动自愈（决议 #22）：残留"发送中"复位为失败，杜绝永远转圈
    this.resetSendingStmt = db.prepare(
      "UPDATE messages SET status = 'failed' WHERE status = 'sending' AND is_mine = 1"
    )
    this.screenUpdateStmt = db.prepare("UPDATE messages SET content = ?, file_ref = ? WHERE id = ? AND kind = 'system'")
    this.unfinishedScreensStmt = db.prepare(`SELECT * FROM messages WHERE kind = 'system'
      AND CASE WHEN json_valid(file_ref) THEN json_extract(file_ref, '$.screen.phase') <> 'ended' ELSE 0 END`)
    // 正文和全文索引必须一起提交；接收消息已有外层事务时，better-sqlite3 使用保存点。
    this.insert = db.transaction((msg: NewMessage) => this.insertWithIndex(msg))
    this.recall = db.transaction((msgId: string) => this.recallWithIndex(msgId))
    this.deleteByConv = db.transaction((convId: string) => this.deleteWithIndex(convId))
  }

  /** 插入消息（按 id 幂等）+ 同步写入全文索引；返回是否真的插入了 */
  private insertWithIndex(msg: NewMessage): boolean {
    const seq = (this.nextSeqStmt.get() as { seq: number }).seq
    const info = this.insertStmt.run({
      id: msg.id,
      convId: msg.convId,
      senderId: msg.senderId,
      isMine: msg.isMine ? 1 : 0,
      kind: msg.kind,
      content: msg.content,
      fileRef: msg.fileRef ?? null,
      ts: msg.ts,
      seq,
      status: msg.status,
      replyTo: msg.replyTo
    })
    if (info.changes === 0) return false
    const tokens = msg.kind === 'system' ? '' : toFtsTokens(msg.content)
    if (tokens) this.insertFtsStmt.run(msg.id, tokens)
    return true
  }

  /** 搜索跳转用：取目标 seq 前后各 radius 条（含自身），按 seq 升序 */
  around(convId: string, seq: number, radius: number): MsgRow[] {
    return this.aroundStmt.all({ convId, seq, radius }) as MsgRow[]
  }

  /** 倒序游标分页：beforeSeq 为 null 取最新一页；返回按 seq 升序（直接渲染） */
  page(convId: string, beforeSeq: number | null, limit: number): MsgRow[] {
    const rows = (
      beforeSeq === null
        ? this.pageFirstStmt.all(convId, limit)
        : this.pageStmt.all(convId, beforeSeq, limit)
    ) as MsgRow[]
    return rows.reverse()
  }

  /** 图片导航按消息顺序向指定方向分页，最近的候选在前。 */
  imagePage(convId: string, seq: number, direction: 'previous' | 'next', limit: number): MsgRow[] {
    const statement = direction === 'previous' ? this.imagePreviousStmt : this.imageNextStmt
    return statement.all(convId, seq, limit) as MsgRow[]
  }

  updateStatus(msgId: string, status: string): void {
    this.statusStmt.run(status, msgId)
  }

  updateScreen(msgId: string, record: ScreenRecord): void {
    this.screenUpdateStmt.run(screenRecordText(record, formatTemplate), JSON.stringify({ screen: record }), msgId)
  }

  /** 仅在应用启动装配时调用；离线时段不补计协助时长。 */
  interruptScreenRecords(): void {
    for (const row of this.unfinishedScreensStmt.all() as MsgRow[]) {
      const record = parseScreenRecord(row.file_ref)
      if (record) this.updateScreen(row.id, { ...record, phase: 'ended', reason: 'interrupted', endedAt: undefined, durationMs: undefined })
    }
  }

  private recallWithIndex(msgId: string): boolean {
    const info = this.recallStmt.run(msgId)
    this.deleteFtsStmt.run(msgId)
    return info.changes > 0
  }

  /** 删除某会话的全部消息及其全文索引（移除聊天 = 删除聊天内容，决议 #125） */
  private deleteWithIndex(convId: string): void {
    this.deleteFtsByConvStmt.run(convId)
    this.deleteByConvStmt.run(convId)
  }

  get(msgId: string): MsgRow | undefined {
    return this.getStmt.get(msgId) as MsgRow | undefined
  }

  resetStaleSending(): number {
    return this.resetSendingStmt.run().changes
  }
}
