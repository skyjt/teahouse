import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { PeerRegistry } from '../net/peer-registry'
import { SearchService } from '../services/search'
import { applyMigrations, MIGRATIONS } from './migrations'
import { MsgRepo } from './msg-repo'

/** 验证大库的近期窗口、全文候选、附件索引及 v19 旧数据。 */
export function verifySearchUpgrade(): void {
  const db = new Database(':memory:')
  try {
    for (const sql of MIGRATIONS.slice(0, 19)) db.exec(sql)
    db.pragma('user_version = 19')
    const repo = new MsgRepo(db)
    const common = { convId: 'single:old', senderId: 'old', isMine: false, ts: 1, status: 'sent' } as const
    db.transaction(() => {
      repo.insert({ ...common, id: 'missing', kind: 'text', content: '青花瓷 A-12345' })
      repo.insert({ ...common, id: 'partial', kind: 'text', content: '青花。瓷 A-12345' })
      repo.insert({ ...common, id: 'long', kind: 'text', content: 'a'.repeat(100000) + '长文本结尾' })
      repo.insert({ ...common, id: 'legacy', kind: 'file', content: '[文件] 青花瓷 A-12345%_\\.txt', fileRef: '{旧格式' })
      repo.insert({ ...common, id: 'photo', kind: 'image', content: '[图片] 非显示名',
        fileRef: JSON.stringify({ name: '青花瓷 A-12345.png', transferId: '内部编号' }) })
      // 模拟正文已落盘、全文索引尚未写入的旧记录，同一游标下还需按消息 id 排序。
      db.exec("DELETE FROM messages_fts WHERE msg_id = 'missing'; UPDATE messages SET seq = 1")
      for (let i = 1; i <= 2400; i++) {
        repo.insert({ ...common, id: 'common' + i, ts: i + 1, kind: 'text', content: '日常合同' })
      }
    })()
    applyMigrations(db)
    applyMigrations(db)
    assert.equal(db.pragma('user_version', { simple: true }), MIGRATIONS.length)
    assert.equal(db.prepare('SELECT COUNT(*) FROM messages_fts').pluck().get(), 2405, '仅补录缺失的中文索引')
    const search = new SearchService(db, new PeerRegistry('self'))
    const opts = { convId: null, query: '青花瓷', kind: 'all', limit: 2 } as const
    assert.deepEqual(search.conversation({ ...opts, query: '' }).map(row => row.msgId), ['common2400', 'common2399'])
    assert.equal(search.query('合同').messageGroups[0]?.count, 2400, '高频词计数不得被候选探测上限截断')
    const recent = search.conversation({ ...opts, query: '合同' })
    assert.deepEqual(recent.map(row => row.msgId), ['common2400', 'common2399'])
    const cursor = { ts: recent[1].ts, seq: recent[1].seq, msgId: recent[1].msgId }
    assert.equal(search.conversation({ ...opts, query: '合同', before: cursor })[0]?.msgId, 'common2398')

    const page = search.conversation(opts)
    assert.deepEqual(page.map(row => row.msgId), ['photo', 'missing'], '近期窗口以外的文本、图片、文件共同排序')
    const before = { ts: page[1].ts, seq: page[1].seq, msgId: page[1].msgId }
    assert.deepEqual(search.conversation({ ...opts, before }).map(row => row.msgId), ['legacy'])
    const summary = search.query('青花瓷 a-123')
    assert.deepEqual(summary.messageGroups.map(row => row.latestMsgId), ['missing'], '逐词核对标点、大小写和部分编号')
    assert.deepEqual(summary.files.map(row => row.msgId), ['photo', 'legacy'])
    assert.deepEqual(search.conversation({ ...opts, query: '2345%_\\.' }).map(row => row.msgId), ['legacy'])
    assert.equal(search.conversation({ ...opts, query: '文本结尾' })[0]?.msgId, 'long')
    assert.deepEqual(search.conversation({ ...opts, query: '内部编号' }), [])
    assert.deepEqual(search.query('非显示名').files, [])
    assert.deepEqual(search.conversation({ ...opts, query: '不存在' }), [])
    repo.recall('photo')
    assert.deepEqual(search.query('青花瓷').files.map(row => row.msgId), ['legacy'], '撤回后附件从名称索引移除')
    db.exec(`CREATE TEMP TRIGGER abort_delete BEFORE DELETE ON messages
      BEGIN SELECT RAISE(ABORT, 'delete failed'); END`)
    assert.throws(() => repo.deleteByConv(common.convId), /delete failed/)
    assert.equal(search.query('青花瓷').messageGroups[0]?.latestMsgId, 'missing', '删除失败必须一并回滚索引')
    db.exec('DROP TABLE messages_fts')
    assert.throws(() => repo.insert({ ...common, id: 'fail', kind: 'text', content: '索引故障' }), /messages_fts/)
    assert.equal(repo.get('fail'), undefined, '索引写入失败不得单独提交正文')
    assert.throws(() => repo.recall('missing'), /messages_fts/)
    assert.equal(repo.get('missing')?.content, '青花瓷 A-12345', '索引删除失败不得单独撤回正文')
    console.log('[db-selftest] v19 搜索迁移、近期窗口、全文候选与附件排序 PASS')
  } finally {
    db.close()
  }
}
