import assert from 'node:assert/strict'
import { nwtCaptureId, nwtKey, type NwtGroup, type NwtMessage, type NwtPeer } from '../../shared/nwt'
import { AssistantContext } from '../services/assistant-context'
import { inboxReport, type InboxQuery } from '../services/assistant-inbox'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo, type NewMessage } from './msg-repo'
import { NwtHistory, nwtInboxContacts } from './nwt-history'

export function verifyAssistantStats(): void {
  const db = openMemoryDatabase()
  try {
    const convs = new ConvRepo(db), messages = new MsgRepo(db)
    const a = convs.ensureSingle('a'), b = convs.ensureSingle('b')
    const team = convs.ensureGroup('team'), dev = convs.ensureGroup('dev')
    db.exec(`INSERT INTO groups(group_id,name,rev) VALUES ('team','甲群',1),('dev','乙群',1);
      INSERT INTO peers(node_id,nick,remark,first_seen,last_seen) VALUES ('a','小林','林工',0,0)`)
    const ctx = new AssistantContext(db, () => '同名', 'self')
    const excluded = new Set<string>()
    const base = { start: 100, end: 200, source: 'all', contacts: true } as const
    const stats = (options: Partial<InboxQuery>, convId?: string) => {
      const query = { ...base, ...options }
      const entries = ctx.inbox(query, convId, excluded)
      const report = inboxReport(query, entries, !!convId)
      assert.doesNotMatch(JSON.stringify(report.result), /同名|甲群|私密|compat:|single:|192\.0\.2|(?:ab){16}/)
      return { ...report.result, entries }
    }
    const group = { scope: 'group' } as const
    const sent = { direction: 'sent' } as const
    const unread = { unread: true } as const
    const badge = { ...unread, unreadTotal: true }
    let serial = 0
    const add = (convId: string, senderId: string, fields?: Partial<NewMessage>) =>
      messages.insert({ id: String(++serial), convId, isMine: senderId === 'self', senderId,
        ts: 100, kind: 'text', content: '私密原话', status: 'sent', ...fields })
    add(a, 'a', { ts: 99 })
    add(a, 'a')
    add(a, 'self')
    add(a, 'former', { isMine: true })
    add(a, 'self', { isMine: false })
    add(b, 'b')
    add(team, 'a')
    add(team, 'b', { ts: 199, kind: 'file', fileRef: JSON.stringify({ name: '图.JPEG', path: '私密路径' }) })
    add(team, 'a', { ts: 200 })
    add(team, 'a', { status: 'recalled' })
    add(team, 'b', { kind: 'system' })
    add(team, 'self')
    add(team, 'self', { status: 'failed' })
    add(dev, 'a')
    assert.equal(stats({}).total, 2)
    assert.equal(stats(sent).total, 1)
    assert.equal(stats({ ...sent, sender: '小林' }).total, 1)
    assert.equal(stats({ ...group, ...sent, sender: '甲群' }).total, 1)
    assert.equal(stats({ ...group, sender: '林 工' }).total, 2)
    assert.equal(stats({ ...group, kind: 'image', keyword: '图.jpg' }).total, 0)
    assert.equal(stats({ ...group, kind: 'image', keyword: '图.jpeg' }).total, 1)
    assert.equal(stats({ ...group, keyword: '私密路径' }).total, 0)
    const groups = stats(group)
    assert.deepEqual([groups.total, groups.accounts, groups.conversations], [3, 2, 2])
    assert.equal(stats(group, team).total, 2)
    assert.throws(() => stats({}, team), /excluded/)
    assert.throws(() => stats(group, a), /excluded/)
    assert.throws(() => stats({ ...group, source: 'ipmsg' }), /parameters/)
    assert.throws(() => stats({ ...sent, ...unread }), /parameters/)

    convs.incUnread(a)
    convs.incUnread(b)
    convs.incUnread(team)
    assert.equal(stats(badge).total, 2)
    assert.equal(stats({ ...group, ...badge }).entries[0].name, '甲群')
    assert.throws(() => stats(unread, a), /unread-range/, '不能按最近 N 条倒推未读')
    assert.throws(() => stats({ ...group, ...badge, sender: '林工' }), /unread-range/)
    assert.equal(stats(unread, b).total, 1, '时段包含该会话全部来信')
    excluded.add(a)
    excluded.add(team)
    assert.equal(stats(badge).total, 1)
    assert.equal(stats(group).total, 1)
    assert.throws(() => stats(group, team), /excluded/)
    excluded.clear()
    for (const id of [a, b, team]) convs.markRead(id)
    assert.equal(stats(unread).total, 0)

    const native = new NwtHistory(db, 'native'), legacy = new NwtHistory(db, 'ipmsg')
    const peer: NwtPeer = { name: '同名', ip: '192.0.2.10', client: 'nwt', group: '', online: false, seen: 0 }
    const chat: NwtGroup = { kind: 'group', id: 'ab'.repeat(16), name: '丙群', owner: 'cd'.repeat(16),
      state: 'joined', members: [], online: false, seen: 0 }
    native.contact(chat)
    native.contact(peer)
    legacy.contact({ ...peer, client: 'ipmsg' })
    const key = nwtKey(chat), ip = peer.ip
    const msg: NwtMessage = { ip, id: 'read', text: '私密记录', at: 160, state: 'received' }
    native.add(msg)
    legacy.add(msg)
    native.markRead(ip, msg.id)
    native.add({ ...msg, id: 'new', at: 120 })
    native.add({ ...msg, id: 'other-day', at: 200 })
    for (const state of ['sent', 'acknowledged', 'pending', 'failed', 'unconfirmed'] as const) {
      native.add({ ...msg, id: state, state })
    }
    const member = { ...msg, conversation: key, sender: peer.name, senderUid: chat.owner }
    native.add({ ...member, id: 'recall', text: '', notice: 'native-recall-request' })
    native.add({ ...member, id: 'first' })
    native.markRead(key, 'first')
    native.add({ ...member, id: 'second', senderUid: 'ef'.repeat(16) })
    native.add({ ...member, id: 'third', conversation: 'group:' + '11'.repeat(16) })
    native.add({ ...member, id: 'reply', state: 'sent' })
    native.add({ ...member, id: 'partial', state: 'partial' })
    assert.equal(stats(sent).total, 3)
    assert.equal(stats({ ...group, ...sent, sender: chat.name }).total, 1)
    const nativeGroup = stats({ ...group, source: 'nwt' })
    assert.deepEqual([nativeGroup.total, nativeGroup.accounts, nativeGroup.conversations], [2, 2, 1])
    assert.equal(stats({ ...group, ...unread, sender: '同名' }).total, 1)
    assert.equal(stats({ ...group, ...badge }).entries[0].name, chat.name)
    assert.equal(stats({ ...group, ...badge, sender: peer.name }).entries[0].name, chat.name)
    assert.equal(stats({ ...group, ...badge, keyword: '记录' }).total, 1)
    assert.equal(stats({ ...unread, source: 'nwt' }).total, 1, '按本机入库序号区分未读，与消息时间顺序无关')
    assert.equal(stats(badge).total, 3)
    const groupId = nwtCaptureId('native', key)
    assert.ok(nwtInboxContacts(db).some(c => c.id === groupId && c.name === chat.name))
    excluded.add(groupId)
    excluded.add(nwtCaptureId('native', ip))
    assert.equal(stats(group).total, 3)
    assert.equal(stats(badge).total, 1, '同 IP 的飞鸽会话有独立的排除键和已读游标')
    excluded.clear()
    native.setChatSetting(ip, 'hidden', true)
    assert.equal(stats(badge).total, 1)
    assert.equal(stats({ source: 'nwt' }).total, 2, '隐藏不删除历史')
    native.setChatSetting(ip, 'hidden', false)
    native.markRead(ip, 'other-day')
    legacy.markRead(ip, 'read')
    native.markRead(key, 'second')
    assert.equal(stats(badge).total + stats({ ...group, ...badge }).total, 0)
    console.log('[db-selftest] PASS —— 私聊和群聊收发、跨渠道同名、未读游标及排除')
  } finally {
    db.close()
  }
}
