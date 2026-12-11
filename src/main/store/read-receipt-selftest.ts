import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { applyMigrations } from './migrations'
import { MsgRepo } from './msg-repo'
import { ReadRepo } from './read-repo'

/** 在 Electron 真实 SQLite ABI 上验证已读回执落库与待发清单（决议 #322，v19）。 */
export function verifyReadReceipts(): void {
  const db = new Database(':memory:')
  try {
    applyMigrations(db)
    const messages = new MsgRepo(db)
    const reads = new ReadRepo(db)

    const seed = [
      { id: 'peer-text', convId: 'single:node-peer', senderId: 'node-peer', kind: 'text', status: 'sent' },
      { id: 'peer-image', convId: 'single:node-peer', senderId: 'node-peer', kind: 'image', status: 'sent' },
      { id: 'peer-file', convId: 'single:node-peer', senderId: 'node-peer', kind: 'file', status: 'sent' },
      { id: 'peer-system', convId: 'single:node-peer', senderId: 'node-peer', kind: 'system', status: 'sent' },
      { id: 'peer-pk', convId: 'single:node-peer', senderId: 'node-peer', kind: 'pk', status: 'sent' },
      { id: 'peer-recalled', convId: 'single:node-peer', senderId: 'node-peer', kind: 'text', status: 'recalled' },
      { id: 'my-text', convId: 'single:node-peer', senderId: 'node-self', kind: 'text', status: 'sent' },
      { id: 'group-text', convId: 'group:g1', senderId: 'node-peer', kind: 'text', status: 'sent' }
    ] as const
    db.transaction(() => {
      seed.forEach((row, index) => {
        messages.insert({
          id: row.id,
          convId: row.convId,
          senderId: row.senderId,
          isMine: row.senderId === 'node-self',
          kind: row.kind,
          content: '内容',
          ts: 1000 + index,
          status: row.status
        })
      })
    })()

    // 待发清单：只列对方发的文本/图片/文件，排除系统提示、PK、撤回，且不含自己发的
    const pending = reads.pendingForReader('single:node-peer', 'node-self', 50)
    assert.deepEqual(
      pending.map((item) => item.id).sort(),
      ['peer-file', 'peer-image', 'peer-text'],
      '待发回执只覆盖对方发的文本/图片/文件'
    )

    // 幂等：重复登记只算一次，第二次返回 false
    assert.equal(reads.add('peer-text', 'node-self', 2000), true)
    assert.equal(reads.add('peer-text', 'node-self', 3000), false)
    assert.deepEqual(reads.readerIds('peer-text'), ['node-self'])
    assert.equal(reads.pendingForReader('single:node-peer', 'node-self', 50).length, 2, '已登记不再重发')

    // 读者顺序按首次已读时间稳定
    reads.add('peer-text', 'node-carol', 2500)
    reads.add('peer-text', 'node-bob', 2100)
    assert.deepEqual(reads.readerIds('peer-text'), ['node-self', 'node-bob', 'node-carol'], '读者按首次已读排序')
    assert.equal(reads.readerIds('peer-text').length, new Set(reads.readerIds('peer-text')).size)

    // 批量取读者只返回有读者的消息，空名单不占位
    const map = reads.byMsgIds(['peer-text', 'peer-image', 'my-text'])
    assert.deepEqual([...map.keys()], ['peer-text'])

    // 撤回与删除会话都要清掉已读记录（决议 #125：删会话=删聊天内容）
    reads.removeByMsg('peer-text')
    assert.deepEqual(reads.readerIds('peer-text'), [])
    reads.add('peer-image', 'node-self', 4000)
    assert.equal(reads.listByConv('single:node-peer').length, 1)
    reads.deleteByConv('single:node-peer')
    assert.equal(reads.listByConv('single:node-peer').length, 0, '删除会话应连带清理已读')
    assert.equal(reads.listByConv('group:g1').length, 0, '其他会话不受影响')

    // 按读者清理（联系人清除预留）
    reads.add('group-text', 'node-peer', 5000)
    reads.deleteByReader('node-peer')
    assert.deepEqual(reads.readerIds('group-text'), [])
  } finally {
    db.close()
  }
}
