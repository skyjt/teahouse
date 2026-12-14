import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PorterService } from '../services/porter'
import { readZip } from '../util/zip-store'
import { openDatabase } from './db'
import { NwtHistory } from './nwt-history'
import { StickerRepo } from './sticker-repo'

export function verifyBackupExport(root: string): void {
  const dir = join(root, 'backup-export')
  mkdirSync(dir)
  const dbPath = join(dir, 'source.db')
  const db = openDatabase(dbPath)
  try {
    const avatarHash = 'a'.repeat(64)
    const avatar = join(dir, avatarHash + '.webp')
    writeFileSync(avatar, '损坏的头像')
    const porter = new PorterService(db, 'self', '我', dir, [], dir, avatarHash)
    const stickers = new StickerRepo(db)
    const source = join(dir, 'sample.bin')
    const bytes = Buffer.alloc(700001, 87)
    writeFileSync(source, bytes)
    stickers.insert('original', source, 1, 1, false)
    const history = new NwtHistory(db, 'native')
    const uid = 'ab'.repeat(16)
    const ip = '192.0.2.1'
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEkAAAAAASUVORK5CYII=',
      'base64'
    )
    const digest = createHash('md5').update(png).digest('hex')
    history.contact({ uid, ip, name: '同事', client: 'nwt', online: false, group: '', avatarDigest: digest, seen: 1 })
    history.storeMedia(digest, png, 'image/png', true)
    const first = { id: 'first', ip, conversation: 'nwt:' + uid, at: 1, text: '已确认', state: 'received' as const }
    history.add(first)

    // 用户取消时无输出，且不留下事务和临时文件。
    const initial = readdirSync(dir).sort()
    assert.equal(porter.prepareBackup().counts.media, 3, '确认前只检查文件信息，未读取并校验头像')
    assert.equal(db.inTransaction, false)
    assert.deepEqual(readdirSync(dir).sort(), initial)
    const backup = porter.prepareBackup()
    const target = join(dir, 'export.pantry-bak')
    writeFileSync(target, '上一次备份')
    assert.throws(() => backup.writeTo(source), /backup-target-conflict/)
    assert.throws(() => backup.writeTo(avatar), /backup-target-conflict/)
    assert.throws(() => backup.writeTo(dbPath), /backup-target-conflict/)
    assert.deepEqual(readFileSync(source), bytes)
    // 在确认框打开期间新增的消息和媒体不应出现在已确认的清单内。
    history.add({ ...first, id: 'second', text: '未确认' })
    stickers.insert('new', source, 1, 1, false)
    backup.writeTo(target)
    const entries = readZip(target)
    assert.deepEqual(JSON.parse(entries.get('manifest.json')!.toString()).counts, backup.counts)
    assert.equal(backup.counts.messages, 1)
    assert.equal(backup.counts.media, 2, '确认后跳过已有的损坏头像，保留其他媒体')
    assert.equal(entries.has('media/avatars/' + avatarHash + '.webp'), false)
    assert.deepEqual(entries.get('media/stickers/original.bin'), bytes)
    assert.equal(entries.has('media/stickers/new.bin'), false)
    assert.deepEqual(entries.get('nwt/media/' + digest), png)
    assert.deepEqual(JSON.parse(entries.get('nwt/history.json')!.toString()).messages, [{ mode: 'native', message: first }])

    // 即使大小不变，内容寻址的数据库媒体和同路径被替换的源文件也不能混入备份。
    const previous = readFileSync(target)
    const beforeFailure = readdirSync(dir).sort()
    const replace = db.prepare('UPDATE nwt_media SET bytes=? WHERE digest=?')
    replace.run(Buffer.alloc(png.length), digest)
    assert.throws(() => backup.writeTo(target), /backup-source-changed/)
    replace.run(png, digest)
    const moved = join(dir, 'moved.bin')
    renameSync(source, moved)
    writeFileSync(source, Buffer.alloc(bytes.length))
    assert.throws(() => backup.writeTo(target), /backup-source-changed/)
    unlinkSync(source)
    assert.throws(() => backup.writeTo(target), /backup-source-changed/)
    renameSync(moved, source)
    const withAvatar = porter.prepareBackup()
    renameSync(avatar, moved)
    writeFileSync(avatar, '更换的头像')
    assert.throws(() => withAvatar.writeTo(target), /backup-source-changed/)
    unlinkSync(avatar)
    assert.throws(() => withAvatar.writeTo(target), /backup-source-changed/)
    renameSync(moved, avatar)
    assert.deepEqual(readFileSync(target), previous)
    assert.deepEqual(readdirSync(dir).sort(), beforeFailure)
  } finally {
    db.close()
  }
}
