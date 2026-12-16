import assert from 'node:assert/strict'
import { join } from 'node:path'
import type { MessageView } from '../../shared/ipc'
import { MSG_TYPES, type MsgPayload } from '../../shared/protocol'
import { makeEnvelope } from '../net/codec'
import { Messenger } from '../net/messenger'
import { PeerRegistry } from '../net/peer-registry'
import { UdpChannel } from '../net/udp'
import { ChatService } from '../services/chat'
import { GroupsService } from '../services/groups'
import { ConvRepo } from './conv-repo'
import { openDatabase } from './db'
import { DedupRepo } from './dedup-repo'
import { GroupRepo } from './group-repo'
import { MsgRepo } from './msg-repo'
import { QueueRepo } from './queue-repo'

/** 在正文和全文索引写入后模拟故障，验证同一信封可以重试且仅在提交后通知。 */
export function verifyTextDelivery(dir: string): void {
  const db = openDatabase(join(dir, 'text-delivery.db'))
  const convRepo = new ConvRepo(db)
  try {
    const selfId = 'receiver'
    const dedup = new DedupRepo(db)
    const queue = new QueueRepo(db)
    const messenger = new Messenger({
      selfId, dedup, queue, registry: new PeerRegistry(selfId),
      udp: new UdpChannel({ port: 0, bindAddress: '127.0.0.1', broadcastTargets: [] })
    })
    const msgRepo = new MsgRepo(db)
    const groupRepo = new GroupRepo(db)
    groupRepo.save({
      groupId: 'team', name: '项目群', members: [selfId, 'sender'], rev: 1,
      updatedBy: 'sender', updatedTs: 1, creatorIp: '127.0.0.1', creatorId: 'sender', ownerId: 'sender', adminIds: [],
      adminSecretHash: '', adminHint: '', description: '', announce: ''
    })
    const deps = { selfId, messenger, convRepo, msgRepo, groupRepo }
    const events: Array<{ id: string; committed: boolean }> = []
    const chat = new ChatService(deps)
    for (const service of [chat, new GroupsService(deps)]) {
      service.on('message', (msg: MessageView) => {
        events.push({ id: msg.id, committed: !db.inTransaction && dedup.has(msg.id) })
      })
    }
    const ftsCount = db.prepare('SELECT count(*) FROM messages_fts WHERE msg_id = ?').pluck()
    const cases = [
      [convRepo.ensureSingle('sender'), { kind: 'text', text: '私聊' }],
      [convRepo.ensureGroup('team'), { kind: 'group-text', text: '群聊', groupId: 'team', groupRev: 1, mentions: [selfId] }]
    ] satisfies Array<[string, MsgPayload]>
    for (const [convId, payload] of cases) {
      const env = makeEnvelope(MSG_TYPES.msg, 'sender', payload)
      const before = convRepo.get(convId)
      // 群聊在最后写入去重标记时失败，连同已设置的 @ 提示和待发通知一起回滚。
      const fault = payload.kind === 'text' ? 'UPDATE OF unread ON conversations' : 'INSERT ON dedup'
      db.exec(`CREATE TEMP TRIGGER fail_text AFTER ${fault}
        BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END`)
      assert.equal(messenger.acceptTcpEnvelope(env), false, '写库失败不能确认')
      assert.equal(msgRepo.get(env.id), undefined)
      assert.equal(ftsCount.get(env.id), 0)
      assert.equal(dedup.has(env.id), false)
      assert.deepEqual(convRepo.get(convId), before)
      assert.deepEqual(events, [])

      db.exec('DROP TRIGGER fail_text')
      assert.equal(messenger.acceptTcpEnvelope(env), true, '故障解除后同 ID 可重试')
      assert.equal(msgRepo.get(env.id)?.content, payload.text)
      assert.deepEqual(events, [{ id: env.id, committed: true }])
      events.length = 0
      assert.equal(messenger.acceptTcpEnvelope(env), true, '重复投递仍确认')
      assert.deepEqual(events, [])
      assert.equal(ftsCount.get(env.id), 1)
      assert.equal(convRepo.get(convId)?.unread, 1)
      assert.equal(convRepo.get(convId)?.mentioned, Number(payload.kind === 'group-text'))
    }
    // 长消息发出后两位成员都退群了。撤回仍需移除他们的原文副本，并保留其他排队消息。
    const text = '离线群消息'.repeat(800)
    const sent = makeEnvelope(MSG_TYPES.msg, selfId, { kind: 'group-text', text, groupId: 'team', groupRev: 1 })
    msgRepo.insert({ id: sent.id, convId: 'group:team', senderId: selfId, isMine: true,
      kind: 'text', content: text, ts: sent.ts, status: 'sent' })
    for (const peerId of ['sender', 'former']) queue.enqueue(sent.id, peerId, JSON.stringify(sent), sent.ts)
    queue.enqueue('other', 'former', '{}', sent.ts)
    groupRepo.save({ ...groupRepo.get('team')!, members: [selfId], rev: 2 })
    assert.equal(chat.recall(sent.id), true)
    assert.equal(msgRepo.get(sent.id)?.status, 'recalled')
    assert.deepEqual(queue.listByPeer('sender'), [])
    assert.deepEqual(queue.listByPeer('former').map(item => item.msgId), ['other'])
    console.log('[db-selftest] 私聊和群聊文本写入回滚、重试去重、提交后通知与撤回清队 PASS')
  } finally {
    // 会话列表刷新由微任务合并，避免同步自测收尾后再查询已关闭的数据库。
    convRepo.list = () => []
    db.close()
  }
}
