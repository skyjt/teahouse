import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { nwtKey, type NwtMessage, type NwtPeer, type NwtGroup } from '../../shared/nwt'
import { PorterService } from '../services/porter'
import { readZip } from '../util/zip-store'
import { openDatabase } from './db'
import { MIGRATIONS } from './migrations'
import { NwtHistory } from './nwt-history'

export function verifyNwtHistory(dir: string): void {
  const path = join(dir, 'nwt-profile.db')
  const old = new Database(path)
  for (const sql of MIGRATIONS.slice(0, 16)) old.exec(sql)
  old.pragma('user_version = 16')
  old
    .prepare(
      "INSERT INTO conversations(id,type,peer_or_group_id,last_ts) VALUES('single:existing','single','existing',100)"
    )
    .run()
  old.close()
  let db = openDatabase(path)
  assert.ok(db.prepare("SELECT 1 FROM conversations WHERE id='single:existing'").get())
  const arrivals: string[] = []
  const incoming = (mode: string, m: NwtMessage) => { arrivals.push(mode + '/' + m.id) }
  let native = new NwtHistory(db, 'native', incoming)
  const legacy = new NwtHistory(db, 'ipmsg', incoming)
  const peer: NwtPeer = {
    uid: 'ab'.repeat(16),
    ip: '192.0.2.10',
    client: 'nwt',
    name: '张敏',
    group: '研发',
    online: true,
    seen: 500
  }
  const key = nwtKey(peer)
  const group: NwtGroup = {
    kind: 'group',
    id: 'de'.repeat(16),
    owner: peer.uid!,
    name: '项目群',
    state: 'joined',
    members: [{ id: peer.uid!, name: peer.name }],
    online: true,
    seen: 501
  }
  const groupKey = nwtKey(group)
  const generic = { ...peer, uid: undefined, client: 'ipmsg' as const }
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEkAAAAAASUVORK5CYII=',
    'base64'
  )
  const digest = createHash('md5').update(png).digest('hex')
  native.contact({ ...peer, avatarDigest: digest }, true)
  native.contact(group)
  native.contact({ ...peer, uid: 'ca'.repeat(16), name: '只打开过的同事' }, true)
  native.contact({ ...peer, uid: 'aa'.repeat(16), name: '未聊过的同事' })
  legacy.contact(generic, true)
  const message = (id: string, conversation: string): NwtMessage => ({
    id,
    ip: peer.ip,
    at: 100,
    conversation,
    state: 'received',
    text: '你好 Hello 🙂 ' + id
  })
  assert.equal(native.unreadCount(), 0)
  db.transaction(() => {
    for (let i = 1; i <= 330; i++) native.add(message('m' + i, key))
  })()
  native.add(message('m1', key))
  assert.equal(arrivals.length, 330)
  assert.equal(native.unreadCount(), 330)
  native.markRead(key, 'm310')
  assert.equal(native.unreadCount(), 20)
  const v1 = 'nwt-img-' + randomUUID(),
    v2 = 'nwt-img-' + randomUUID(),
    v3 = 'nwt-img-' + randomUUID(),
    imgKey = peer.uid + '/' + digest
  const imagePart = (viewerId: string) => ({
    kind: 'image' as const,
    key: imgKey,
    viewerId,
    state: 'ready' as const
  })
  native.storeMedia(digest, png, 'image/png', true)
  native.add({
    ...message('g', groupKey),
    text: '图文内部字段',
    sender: peer.name,
    senderUid: peer.uid,
    parts: [imagePart(v1), { kind: 'text', text: '说明' }, imagePart(v2), { kind: 'text', text: '补充' }]
  })
  native.add({ ...message('photo', key), parts: [imagePart(v3)] })
  native.add({ ...message('offered', key), file: { name: '资料.pdf', size: 4, state: 'offered' } })
  native.add({ ...message('saved', key), file: { name: '已保存.txt', size: 7, state: 'saved' } })
  const savedPath = join(dir, '已保存 (1).txt')
  native.update(native.get('saved')!, savedPath)
  native.update(native.get('saved')!)
  assert.equal(legacy.savedFile('saved'), undefined)
  assert.equal(native.locateSavedFile('offered', savedPath), false)
  native.add({ ...message('receipt', key), state: 'pending' })
  native.add({
    ...message('partial-image', key),
    parts: [
      {
        kind: 'image',
        key: peer.uid + '/' + 'ff'.repeat(16),
        viewerId: 'nwt-img-' + randomUUID(),
        state: 'loading'
      }
    ]
  })
  legacy.add({ ...message('m1', peer.ip), conversation: undefined, notice: 'nudge' })
  assert.equal(native.unreadCount(), 25)
  assert.deepEqual(arrivals.slice(330), ['native/g', 'native/photo', 'native/offered', 'native/saved', 'native/partial-image', 'ipmsg/m1'])
  legacy.add(message('imported', peer.ip), false)
  assert.equal(legacy.unreadCount(), 2)
  assert.equal(arrivals.at(-1), 'ipmsg/m1')
  legacy.remove('imported')
  assert.equal(legacy.unreadCount(), 1)
  db.close()
  db = openDatabase(path)
  native = new NwtHistory(db, 'native')
  native.recoverInterrupted()
  const direct = native.list().find((e) => nwtKey(e.contact) === key)!
  assert.deepEqual(
    [direct.contact.name, direct.contact.online, direct.unread, direct.lastReceivedId],
    ['张敏', false, 24, 'partial-image']
  )
  assert.ok(native.list().find((e) => e.contact.name === '只打开过的同事')!.opened)
  assert.equal(native.list().find((e) => e.contact.name === '未聊过的同事')!.opened, 0)
  const ids: string[] = []
  let cursor: number | null = null
  do {
    const page = native.page(key, cursor)
    ids.unshift(...page.messages.map((m) => m.id))
    cursor = page.before
  } while (cursor)
  assert.equal(ids.length, 335)
  assert.equal(ids[0], 'm1')
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(native.get('receipt')?.state, 'unconfirmed')
  assert.equal(native.get('offered')?.file?.state, 'expired')
  assert.deepEqual(native.savedFile('saved'), { name: '已保存.txt', size: 7, path: savedPath })
  assert.deepEqual(native.get('partial-image')?.parts?.[0], {
    ...native.get('partial-image')?.parts?.[0],
    state: 'failed',
    reason: 'transfer'
  })
  assert.deepEqual(native.viewer(v1)?.bytes, png)
  assert.deepEqual(native.media(digest, true)?.bytes, png)
  assert.deepEqual(native.neighbors(v2, groupKey), { previous: v1, next: null })
  assert.deepEqual(native.neighbors(v3, key), { previous: null, next: null })
  assert.equal(new NwtHistory(db, 'ipmsg').page(peer.ip, null).messages[0].notice, 'nudge')
  native.contact({ ...peer, ip: '192.0.2.42', name: '新名字', avatarDigest: digest })
  assert.equal(native.list().filter((e) => nwtKey(e.contact) === key).length, 1)
  assert.equal(native.page(key, null).messages.length, 60)
  const zip = join(dir, 'with-nwt.pantry-bak'),
    text = join(dir, 'with-nwt.txt'),
    subset = join(dir, 'ordinary-only.bak')
  const porter = new PorterService(db, 'self', '我', dir)
  const entry = (history: NwtHistory, target: string) => history.list().find(e => nwtKey(e.contact) === target)!
  const previousPage = native.page(key, null)
  assert.ok(native.setChatSetting(key, 'pinned', true))
  assert.ok(native.setChatSetting(key, 'muted', true))
  assert.equal(native.unreadCount(), 25)
  assert.ok(native.setChatSetting(key, 'hidden', true))
  assert.equal(native.unreadCount(), 1)
  native.contact({ ...peer, name: '新名字', seen: Date.now() })
  native.add(previousPage.messages[0])
  native.update(previousPage.messages[0])
  assert.ok(entry(native, key).hidden)
  assert.deepEqual(native.page(key, null), previousPage)
  assert.ok(native.isMuted(key))
  assert.equal(native.isMuted(groupKey), false)
  assert.equal(native.setChatSetting('nwt:missing', 'pinned', true), false)
  porter.export('backup', zip)
  porter.export('txt', text)
  assert.ok(readFileSync(text, 'utf8').includes('你好 Hello 🙂 m1'))
  porter.export('backup', subset, { convId: 'single:existing' })
  assert.equal(readZip(subset).has('nwt/history.json'), false)
  const restoredDb = openDatabase(join(dir, 'restored-nwt.db'))
  const importer = new PorterService(restoredDb, 'another', '另一个设备', dir)
  assert.equal(importer.importBackup(zip).imported, 337)
  assert.equal(importer.importBackup(zip).skipped, 337)
  const restored = new NwtHistory(restoredDb, 'native')
  assert.equal(restored.savedFile('saved')?.path, null)
  const relocated = join(dir, '另一个位置.txt')
  assert.equal(restored.locateSavedFile('saved', relocated), true)
  assert.equal(restored.savedFile('saved')?.path, relocated)
  assert.equal(restored.list().find((e) => nwtKey(e.contact) === key)?.unread, 24)
  const image = restored.page(groupKey, null).messages[0].parts?.[0]
  assert.ok(image?.kind === 'image' && image.viewerId)
  assert.deepEqual(restored.viewer(image.viewerId)?.bytes, png)
  assert.equal(restored.list().find((e) => nwtKey(e.contact) === key)?.contact.name, '新名字')
  const preferences = (h: NwtHistory) => {
    const e = entry(h, key)
    return [!!e.pinned, !!e.muted, !!e.hidden]
  }
  assert.deepEqual(preferences(restored), [true, true, true])
  assert.equal(restored.setChatSetting(key, 'pinned', false), true)
  importer.importBackup(zip)
  assert.deepEqual(preferences(restored), [false, true, true])
  restored.contact(entry(restored, key).contact, true)
  assert.deepEqual(preferences(restored), [false, true, false])
  restored.setChatSetting(key, 'hidden', true)
  restored.add(message('new-after-hide', key))
  assert.deepEqual(preferences(restored), [false, true, false])
  assert.equal(restored.get('photo')?.parts?.[0].kind, 'image')
  restored.setChatSetting(groupKey, 'hidden', true)
  restored.add(message('another-private', key))
  assert.ok(entry(restored, groupKey).hidden)
  restored.add(message('new-group', groupKey))
  assert.equal(!!entry(restored, groupKey).hidden, false)

  // 同一轮界面刷新可合并多次写入。仅有追加时，旧页不必重读。
  const versions = (target: string) => {
    const { revision, editRevision = 0 } = entry(restored, target)
    return [revision, editRevision]
  }
  const [append] = versions(key)
  assert.ok(append > 0)
  assert.deepEqual(versions(key), [append, 0])
  const groupVersions = versions(groupKey)
  restored.update({ ...restored.get('m1')!, text: '更新旧页上的消息' })
  const edited = restored.revision
  assert.ok(edited > append)
  assert.deepEqual(versions(key), [edited, edited])
  restored.add(message('after-edit', key))
  const added = restored.revision
  assert.ok(added > edited)
  restored.markRead(key, 'after-edit')
  restored.contact({ ...peer, name: '联系人改名' })
  restored.setChatSetting(key, 'pinned', true)
  restored.add(message('after-edit', key))
  restored.update(message('missing', key))
  restored.remove('missing')
  assert.deepEqual(versions(key), [added, edited])
  restored.remove('m1')
  const removed = restored.revision
  assert.ok(removed > added)
  assert.deepEqual(versions(key), [removed, removed])
  assert.deepEqual(versions(groupKey), groupVersions)
  restored.invalidate()
  const invalidated = restored.revision
  assert.ok(invalidated > removed)
  assert.deepEqual(versions(key), [invalidated, invalidated])
  assert.deepEqual(versions(groupKey), [invalidated, invalidated])
  restored.add(message('after-invalidation', key))
  assert.deepEqual(versions(key), [restored.revision, invalidated])

  // 历史查询与跳转使用本机顺序。此前的同时间消息已超过 5 页，且 m1 已删。
  const search = { convId: key, kind: 'all' as const, query: 'helLO 你好 🙂', limit: 2 }
  const recent = restored.search(search)
  assert.deepEqual(recent.map(h => h.msgId), ['after-invalidation', 'after-edit'])
  const tail = recent[1]
  const next = restored.search({ ...search, before: { ts: 0, seq: tail.seq, msgId: tail.msgId } })
  assert.deepEqual(next.map(h => h.msgId), ['another-private', 'new-after-hide'])
  assert.equal(restored.search({ ...search, limit: 500 }).length, 100)
  const [oldHit] = restored.search({ ...search, query: 'Hello m100' })
  const context = restored.context(key, oldHit.msgId)!
  assert.equal(context.messages.length, 51)
  assert.equal(context.messages[25].id, 'm100')
  assert.equal(context.messages[0].id, 'm75')
  assert.equal(context.messages[50].id, 'm125')
  assert.equal(restored.page(key, context.before).messages.at(-1)?.id, 'm74')
  assert.equal(restored.context(key, 'm27')?.before, null, '恰好 25 条更早记录时不显示翻页入口')
  assert.equal(restored.context(key, 'm1'), undefined)
  assert.equal(restored.context(key, 'g'), undefined)
  assert.equal(restored.context(groupKey, 'm100'), undefined)
  assert.equal(restored.context(key, 'after-invalidation')?.messages.length, 26)
  assert.throws(() => restored.search({ ...search, convId: null }), /invalid-nwt-search/)
  assert.throws(() => restored.search({ ...search, kind: 'image' }), /invalid-nwt-search/)

  const groupSearch = { convId: groupKey, kind: 'message' as const, query: '补充 说明' }
  const [caption] = restored.search(groupSearch)
  assert.equal(caption.senderName, peer.name)
  assert.equal(caption.msgId, 'g')
  assert.equal(caption.snippet, '说明 补充')
  assert.deepEqual(restored.search({ ...groupSearch, query: '说明补充' }), [], '不能跨图片合成一个词')
  assert.deepEqual(restored.search({ ...groupSearch, query: '图文内部字段' }), [], '图文不能命中未显示的原始 text')
  assert.deepEqual(restored.search({ ...groupSearch, query: digest }), [], '不搜索图片标识')
  assert.deepEqual(restored.search({ ...groupSearch, query: peer.name }), [], '不搜索发送人')
  assert.deepEqual(restored.search({ ...search, query: 'partial-image' }), [], '纯图消息无可搜索正文')
  assert.deepEqual(restored.search({ ...search, query: '另一个位置' }), [], '不搜索本机路径')
  const [saved] = restored.search({ ...search, kind: 'file', query: '.TXT 已保存' })
  assert.equal(saved.title, '已保存.txt')
  assert.equal(saved.kind, 'file')
  assert.equal(saved.fileRef, undefined)
  assert.deepEqual(restored.search({ ...search, kind: 'message', query: '已保存' }), [])
  assert.deepEqual(restored.search({ ...search, kind: 'file', query: 'Hello' }), [])
  const ipmsg = new NwtHistory(restoredDb, 'ipmsg')
  const ipSearch = { ...search, convId: peer.ip, query: '' }
  assert.deepEqual(ipmsg.search(ipSearch), [], '震动消息的协议原文不可搜索')
  ipmsg.add({ ...message('old-ip', peer.ip), state: 'sent', text: '报告 100%_A\\B' })
  restored.add({ ...message('old-ip', peer.ip), text: '其他协议的同 ID 消息' })
  const [ipHit] = ipmsg.search({ ...ipSearch, query: '100%_a\\b 报告' })
  assert.equal(ipHit.isMine, true)
  assert.equal(ipHit.snippet, '报告 100%_A\\B')
  assert.deepEqual(restored.search({ ...ipSearch, query: '%' }), [])
  assert.equal(ipmsg.context(peer.ip, 'old-ip')?.messages.at(-1)?.text, ipHit.snippet)
  assert.equal(restored.context(peer.ip, 'old-ip')?.messages[0].text, '其他协议的同 ID 消息')
  assert.equal(restored.context(key, 'old-ip'), undefined)
  assert.equal(entry(restored, key).unread, 1, '搜索和跳转不推进已读游标')
  ipmsg.add({ ...message('escaped', peer.ip), text: '项目 "蓝色"\n交付 100%_A' })
  restoredDb.prepare("UPDATE nwt_messages SET payload=replace(payload, '项目', ?) WHERE mode='ipmsg' AND id='escaped'")
    .run('\\u9879\\u76ee')
  assert.equal(ipmsg.search({ ...ipSearch, query: '项目 "蓝色"\n交付 100%_a' })[0].msgId, 'escaped')
  assert.deepEqual(ipmsg.search({ ...ipSearch, query: 'u9879' }), [], '不匹配转义编码')
  assert.deepEqual(ipmsg.search({ ...ipSearch, query: '1%_A' }), [], '百分号与下划线按字面搜索')
  assert.equal(ipmsg.search({ ...ipSearch, query: '%' }).length, 2)
  ipmsg.add({ ...message('literal-glob', peer.ip), text: '版本 *?[3]' })
  assert.equal(ipmsg.search({ ...ipSearch, query: '*?[3]' })[0].msgId, 'literal-glob')
  assert.deepEqual(ipmsg.search({ ...ipSearch, query: '版*]' }), [], 'GLOB 元字符按字面搜索')
  db.close()
  restoredDb.close()
  assert.throws(() => restored.search(search), '数据库不可用时不能回报空结果')
  assert.throws(() => restored.context(key, 'm100'), '读取失败与目标不存在分别处理')
  console.log(
    '[db-selftest] Internal and legacy chat history: v16 upgrade, offline profiles, >256 messages, image originals, receipt recovery, read cursors and backup round trip PASS'
  )
}
