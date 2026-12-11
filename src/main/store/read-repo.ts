import type DatabaseT from 'better-sqlite3'

// 消息已读回执存储（决议 #322，SQLite v19）。
// 权威状态只在这里：渲染层拿到的 readBy 是主进程投影，回执报文只带消息 id，
// 姓名与人数一律本地解析，因此本表不存任何展示文本，也不进 FTS、不进诊断正文。

export interface ReadRow {
  msg_id: string
  reader_id: string
  read_ts: number
}

/** 消息 → 读者 id 列表（按首次已读时间升序，看板顺序稳定） */
export type ReadByMap = Map<string, string[]>

export class ReadRepo {
  private readonly insertStmt: DatabaseT.Statement
  private readonly listByMsgStmt: DatabaseT.Statement
  private readonly listByConvStmt: DatabaseT.Statement
  private readonly deleteByMsgStmt: DatabaseT.Statement
  private readonly deleteByConvStmt: DatabaseT.Statement
  private readonly deleteByReaderStmt: DatabaseT.Statement
  private readonly pendingAsReaderStmt: DatabaseT.Statement

  constructor(db: DatabaseT.Database) {
    this.insertStmt = db.prepare(
      'INSERT OR IGNORE INTO message_reads (msg_id, reader_id, read_ts) VALUES (?, ?, ?)'
    )
    this.listByMsgStmt = db.prepare(
      'SELECT msg_id, reader_id, read_ts FROM message_reads WHERE msg_id = ? ORDER BY read_ts, reader_id'
    )
    this.listByConvStmt = db.prepare(
      `SELECT r.msg_id, r.reader_id, r.read_ts FROM message_reads r
       JOIN messages m ON m.id = r.msg_id WHERE m.conv_id = ? ORDER BY r.read_ts, r.reader_id`
    )
    this.deleteByMsgStmt = db.prepare('DELETE FROM message_reads WHERE msg_id = ?')
    // 删除会话 = 删除聊天内容（决议 #125）口径：已读记录随消息一并清除
    this.deleteByConvStmt = db.prepare(
      'DELETE FROM message_reads WHERE msg_id IN (SELECT id FROM messages WHERE conv_id = ?)'
    )
    this.deleteByReaderStmt = db.prepare('DELETE FROM message_reads WHERE reader_id = ?')
    // 本机作为读者、且尚未登记过的对方消息（决议 #322 回执发出去重锚点）
    this.pendingAsReaderStmt = db.prepare(
      `SELECT m.id, m.sender_id FROM messages m
       WHERE m.conv_id = ? AND m.is_mine = 0
         AND m.kind IN ('text', 'image', 'file') AND m.status <> 'recalled'
         AND NOT EXISTS (SELECT 1 FROM message_reads r WHERE r.msg_id = m.id AND r.reader_id = ?)
       ORDER BY m.seq DESC LIMIT ?`
    )
  }

  /** 幂等落库：重复或迟到的回执不改变已有记录；返回本条是否为新记录 */
  add(msgId: string, readerId: string, ts: number): boolean {
    return this.insertStmt.run(msgId, readerId, ts).changes > 0
  }

  listByMsg(msgId: string): ReadRow[] {
    return this.listByMsgStmt.all(msgId) as ReadRow[]
  }

  /** 单条消息的读者列表，供消息状态事件携带最小增量 */
  readerIds(msgId: string): string[] {
    return (this.listByMsgStmt.all(msgId) as ReadRow[]).map((row) => row.reader_id)
  }

  /** 分页渲染用：一次取多条消息的读者，避免逐条查询 */
  byMsgIds(msgIds: string[]): ReadByMap {
    const map: ReadByMap = new Map()
    for (const id of msgIds) {
      const readers = this.readerIds(id)
      if (readers.length > 0) map.set(id, readers)
    }
    return map
  }

  listByConv(convId: string): ReadRow[] {
    return this.listByConvStmt.all(convId) as ReadRow[]
  }

  /** 撤回后原消息不再展示，已读记录同步清除 */
  removeByMsg(msgId: string): void {
    this.deleteByMsgStmt.run(msgId)
  }

  deleteByConv(convId: string): void {
    this.deleteByConvStmt.run(convId)
  }

  /** 预留给联系人清除等场景：某节点作为读者的记录整体作废 */
  deleteByReader(readerId: string): void {
    this.deleteByReaderStmt.run(readerId)
  }

  /**
   * 本机已打开会话但尚未登记已读、且值得发回执的对方消息（决议 #322）。
   * 覆盖范围=对方发的文本/图片/文件；系统提示、撤回、PK、震屏不参与；已登记过的不重发。
   * 按 seq 倒序取最近的若干条，避免长期未读的会话一次铺开过大。
   */
  pendingForReader(convId: string, readerId: string, limit: number): Array<{ id: string; senderId: string }> {
    const rows = this.pendingAsReaderStmt.all(convId, readerId, limit) as Array<{
      id: string
      sender_id: string
    }>
    return rows.map((row) => ({ id: row.id, senderId: row.sender_id }))
  }
}
