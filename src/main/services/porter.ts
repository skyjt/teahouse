import { appendNwtBackup, exportNwtHistory, importNwtBackup } from './nwt-backup'
import { isNwtGroup, nwtKey, nwtMessageKey, nwtNoticeText } from '../../shared/nwt'
import { tr, getLanguage, formatTemplate } from '../../i18n'
import { messageText, parseSystemMessage, pkResultText, screenDuration, screenRecordText } from '../../i18n/messages'
import type DatabaseT from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import {
  closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync,
  realpathSync, renameSync, statSync, unlinkSync, writeFileSync, type BigIntStats
} from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import type { DataExportOptions, DataImportResult, ExportFormat, MessageView } from '../../shared/ipc'
import { AVATAR_MAX_BYTES, GROUP_MAX_MEMBERS, LIMITS, isAvatarHash } from '../../shared/protocol'
import { parseScreenRecord } from '../../shared/remote-view'
import { parsePkRef, pkLabel } from '../../shared/pk'
import { toFtsTokens } from '../store/fts'
import { isPathInsideAny } from '../util/path-policy'
import { readZip, writeStoreZip, type ZipSource } from '../util/zip-store'
import { avatarHashOf, isValidAvatarBytes } from './avatar-store'

interface MessageDump {
  id: string
  convId: string
  senderId: string
  isMine: boolean
  kind: string
  content: string
  fileRef: string | null
  replyTo?: string | null
  ts: number
  status: string
}

interface ConvDump {
  id: string
  type: string
  peerId: string
  lastTs: number
  unread?: number
  pinned?: number
  muted?: number
  mentioned?: number
}

interface PeerDump {
  nodeId: string
  nick: string
  remark: string
  company: string
  dept: string
  team: string
  avatar: number
  avatarHash?: string
  host: string
  platform: string
  ip: string
  udpPort: number
  tcpPort: number
  profileRev: number
  caps: string
  ver: string
  firstSeen: number
  lastSeen: number
}

interface Manifest {
  formatVer: 1
  exportedAt: number
  exportedBy: string
  nick: string
  avatarHash?: string
  counts: {
    conversations: number
    messages: number
    peers: number
    groups: number
    stickers: number
    transfers: number
    media: number
  }
}

interface GroupDump {
  groupId: string
  name: string
  members: string[]
  rev: number
  updatedBy: string
  updatedTs: number
  creatorIp?: string
  creatorId?: string
  ownerId?: string
  adminIds?: string[]
  avatarHash?: string
  adminSecretHash?: string
  adminHint?: string
  description?: string
  announce?: string
}

interface StickerDump {
  id: string
  path: string
  w: number
  h: number
  animated: number
  sort: number
  added: number
  archivePath?: string
}

interface TransferDump {
  transferId: string
  msgId: string
  peerId: string
  direction: string
  files: string
  status: string
  bytesDone: number
  total: number
  ts: number
  expiresAt?: number
  archivePath?: string
}

interface FilesBlob {
  name?: string
  savedPath?: string
}

interface MediaFile {
  path: string
  data: Buffer
}

interface ImportStatements {
  peerUpsert: DatabaseT.Statement
  groupUpsert: DatabaseT.Statement
  groupGet: DatabaseT.Statement
  convUpsert: DatabaseT.Statement
  transferInsert: DatabaseT.Statement
  mediaFiles: DatabaseT.Statement
  updateMediaFiles: DatabaseT.Statement
  stickerInsert: DatabaseT.Statement
  stickerPath: DatabaseT.Statement
  updateStickerPath: DatabaseT.Statement
  messageExists: DatabaseT.Statement
  messageInsert: DatabaseT.Statement
  messageFtsInsert: DatabaseT.Statement
  convBump: DatabaseT.Statement
  maxMessageSeq: DatabaseT.Statement
}

export class PorterService {
  constructor(
    private readonly db: DatabaseT.Database,
    private readonly selfId: string,
    private readonly nick: string,
    private readonly mediaDir: string,
    private readonly extraMediaRoots: string[] = [],
    private readonly avatarDir = '',
    private readonly selfAvatarHash = ''
  ) {}

  private managedMediaRoots(): string[] {
    return [this.mediaDir, ...this.extraMediaRoots]
  }

  export(format: ExportFormat, path: string, options?: DataExportOptions): void {
    if (format === 'backup') {
      this.prepareBackup(options).writeTo(path)
      return
    }
    const messages = this.messages(options)
    const nwt = exportNwtHistory(this.db, options)
    const names = new Map(nwt.contacts.map(c => [c.mode + '/' + nwtKey(c.contact), c.contact.name]))
    for (const {mode, message: m} of nwt.messages) {
      const content = m.parts?.length ? m.parts.map(p => p.kind === 'text' ? p.text : tr('[图片]')).join(' ') :
        m.file ? tr('[文件]') + ' ' + m.file.name : m.notice ? tr(nwtNoticeText[m.notice]) : m.text
      messages.push({ id:m.id, convId:'compat:'+nwtMessageKey(m), senderId:m.sender || names.get(mode+'/'+nwtMessageKey(m)) || m.ip,
        isMine:m.state !== 'received', kind:'text', content, fileRef:null, ts:m.at, status:m.state })
    }
    if (nwt.messages.length) messages.sort((a,b) => a.ts-b.ts)
    writeFileSync(path, format === 'html' ? this.renderHtml(messages) : this.renderText(messages))
  }

  importBackup(path: string): DataImportResult {
    const entries = readZip(path)
    const manifest = this.parseJson<Manifest>(entries.get('manifest.json'))
    if (!manifest || manifest.formatVer !== 1 || !manifest.exportedBy) {
      throw new Error('bad-backup:manifest')
    }
    const convs = this.parseJsonl<ConvDump>(entries.get('conversations.jsonl'))
    const peers = this.parseJsonl<PeerDump>(entries.get('peers.jsonl'))
    const messages = this.parseJsonl<MessageDump>(entries.get('messages.jsonl'))
    const groups = this.parseJsonl<GroupDump>(entries.get('groups.jsonl'))
    const stickers = this.parseJsonl<StickerDump>(entries.get('stickers.jsonl'))
    const transfers = this.parseJsonl<TransferDump>(entries.get('transfers.jsonl'))
    const avatarHashes = this.avatarHashes(peers, groups, manifest.avatarHash)
    const statements = this.prepareImportStatements()
    let nextSeq =
      ((statements.maxMessageSeq.get() as { seq?: number } | undefined)?.seq ?? 0) + 1

    const created: string[] = []
    const tx = this.db.transaction(() => {
      for (const peer of peers) this.importPeer(peer, statements)
      for (const group of groups) this.importGroup(group, manifest.exportedBy, statements)
      for (const conv of convs) this.importConv(conv, manifest.exportedBy, statements)
      for (const transfer of transfers) this.importTransfer(transfer, entries, manifest.exportedBy, statements, created)
      for (const sticker of stickers) this.importSticker(sticker, entries, statements, created)
      let imported = 0
      let skipped = 0
      for (const msg of messages) {
        if (this.importMessage(msg, manifest.exportedBy, statements, nextSeq)) {
          imported += 1
          nextSeq += 1
        } else {
          skipped += 1
        }
      }
      const nwt = importNwtBackup(this.db, entries)
      return { imported: imported + nwt.imported, skipped: skipped + nwt.skipped }
    })
    let result: DataImportResult
    try {
      result = tx()
    } catch (err) {
      // SQLite 回滚不会撤销文件写入，只清理本次独占创建的文件。
      removeCreatedFiles(created)
      throw err
    }
    this.restoreAvatars(entries, avatarHashes)
    if (
      isAvatarHash(manifest.avatarHash) &&
      this.avatarDir &&
      existingFile(join(this.avatarDir, `${manifest.avatarHash}.webp`))
    ) {
      result.profileAvatarHash = manifest.avatarHash
    }
    return result
  }

  prepareBackup(options?: DataExportOptions): { counts: Manifest['counts']; writeTo(path: string): void } {
    const messages = this.messages(options)
    const byDate = options?.fromTs !== undefined || options?.toTs !== undefined
    const scoped = !!options?.convId || byDate
    let conversations = this.conversations(options)
    let groups = this.groups()
    let peers = this.peers()
    const transfers = this.transfers(messages, options)
    if (byDate) {
      const messageConvs = new Set(messages.map((msg) => msg.convId))
      conversations = conversations.filter((conv) => messageConvs.has(conv.id))
    }
    if (scoped) {
      const groupIds = new Set(conversations.filter((conv) => conv.type === 'group').map((conv) => conv.peerId))
      groups = groups.filter((group) => groupIds.has(group.groupId))
      const peerIds = new Set(conversations.filter((conv) => conv.type === 'single').map((conv) => conv.peerId))
      for (const group of groups) {
        delete group.adminSecretHash
        delete group.adminHint
        for (const member of group.members) peerIds.add(member)
      }
      for (const msg of messages) peerIds.add(msg.senderId)
      for (const transfer of transfers) peerIds.add(transfer.peerId)
      peers = peers.filter((peer) => peerIds.has(peer.nodeId))
    }
    const stickers = scoped ? [] : this.stickers()
    const selfAvatar = scoped ? undefined : this.selfAvatarHash
    const avatarHashes = this.avatarHashes(peers, groups, selfAvatar)
    // 确认框可能停留很久。固定记录和文件身份，不持有打开的文件、数据库事务或媒体内容。
    const entries: ZipSource[] = []
    const avatars: { name: string; hash: string; file: string; initial: BigIntStats }[] = []
    const sources = new Set<string>()
    const names = new Set<string>()
    const roots = this.managedMediaRoots().filter(root => root && existsSync(root)).map(root => sourceAccess(() => realpathSync(root)))
    const addFile = (name: string, path: string, avatar?: string) => {
      if (names.has(name)) return
      const file = sourceAccess(() => realpathSync(path))
      const allowed = avatar ? [sourceAccess(() => realpathSync(this.avatarDir))] : roots
      if (!isPathInsideAny(file, allowed)) throw new Error('backup-source-changed')
      const initial = sourceAccess(() => statSync(file, { bigint: true }))
      if (!initial.isFile()) throw new Error('backup-source-changed')
      sources.add(fileId(initial))
      if (avatar && (initial.size === 0n || initial.size > AVATAR_MAX_BYTES)) return
      names.add(name)
      if (avatar) avatars.push({ name, hash: avatar, file, initial })
      else entries.push({ name, chunks: buffer => readMedia(file, initial, buffer) })
    }
    for (const transfer of transfers) {
      const file = savedPathOf(transfer.files)
      if (transfer.archivePath && file) addFile(transfer.archivePath, file)
    }
    for (const sticker of stickers) {
      if (sticker.archivePath) addFile(sticker.archivePath, sticker.path)
    }
    if (this.avatarDir) for (const hash of avatarHashes) {
      const path = join(this.avatarDir, `${hash}.webp`)
      if (existingFile(path)) addFile(`media/avatars/${hash}.webp`, path, hash)
    }
    const nwt = exportNwtHistory(this.db, options)
    const nwtGroups = nwt.contacts.filter(c => isNwtGroup(c.contact)).length
    const nwtConversations = new Set(nwt.messages.map(m => m.mode + '/' + nwtMessageKey(m.message)))
    for (const c of nwt.contacts) if (c.opened || isNwtGroup(c.contact)) nwtConversations.add(c.mode + '/' + nwtKey(c.contact))
    const nwtEntries: ZipSource[] = []
    const mediaCount = entries.length + appendNwtBackup(this.db, nwt, nwtEntries)
    const manifest: Manifest = {
      formatVer: 1,
      exportedAt: Date.now(),
      exportedBy: this.selfId,
      nick: this.nick,
      ...(isAvatarHash(selfAvatar) ? { avatarHash: selfAvatar } : {}),
      counts: {
        conversations: conversations.length + nwtConversations.size,
        messages: messages.length + nwt.messages.length,
        peers: peers.length + nwt.contacts.length - nwtGroups,
        groups: groups.length + nwtGroups,
        stickers: stickers.length,
        transfers: transfers.length,
        media: mediaCount + avatars.length
      }
    }
    const transferMetadata = scoped ? transfers.map((t) => ({ ...t, files: rewriteFilesBlob(t.files, null) })) : transfers
    function* backupEntries(): Iterable<ZipSource> {
      yield* entries
      // 头像可选。确认后逐张校验，跳过原本就损坏的头像，清单按实际写入数生成。
      let media = mediaCount
      if (avatars.length) {
        const buffer = Buffer.allocUnsafe(AVATAR_MAX_BYTES)
        for (const { name, hash, file, initial } of avatars) {
          for (const data of readMedia(file, initial, buffer)) {
            if (!isValidAvatarBytes(data) || avatarHashOf(data) !== hash) continue
            yield { name, data }
            media++
          }
        }
      }
      yield* nwtEntries
      manifest.counts.media = media
      yield { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') }
      yield jsonlEntry('conversations.jsonl', conversations)
      yield jsonlEntry('messages.jsonl', messages)
      yield jsonlEntry('peers.jsonl', peers)
      yield jsonlEntry('groups.jsonl', groups)
      yield jsonlEntry('stickers.jsonl', stickers)
      yield jsonlEntry('transfers.jsonl', transferMetadata)
    }
    return {
      counts: manifest.counts,
      writeTo: (path) => {
        const target = lstatSync(path, { bigint: true, throwIfNoEntry: false })
        if (target) {
          if (!target.isFile() || sources.has(fileId(target))) throw new Error('backup-target-conflict')
          if (!this.db.memory) {
            for (const suffix of ['', '-wal', '-shm', '-journal']) {
              const dbFile = statSync(this.db.name + suffix, { bigint: true, throwIfNoEntry: false })
              if (dbFile && fileId(target) === fileId(dbFile)) throw new Error('backup-target-conflict')
            }
          }
        }
        writeStoreZip(path, backupEntries())
      }
    }
  }

  private conversations(options?: DataExportOptions): ConvDump[] {
    const where = options?.convId ? 'WHERE id = ?' : ''
    const params = options?.convId ? [options.convId] : []
    return this.db
      .prepare(
        `SELECT id, type, peer_or_group_id AS peerId, last_ts AS lastTs,
                unread, pinned, muted, mentioned
         FROM conversations ${where} ORDER BY last_ts ASC`
      )
      .all(...params) as ConvDump[]
  }

  private messages(options?: DataExportOptions): MessageDump[] {
    const { clause, params } = messageWhere(options)
    const rows = this.db
      .prepare(
        `SELECT id, conv_id AS convId, sender_id AS senderId, is_mine AS isMine, kind,
                content, file_ref AS fileRef, reply_to AS replyTo, ts, status
         FROM messages ${clause} ORDER BY seq ASC`
      )
      .all(...params) as Array<Omit<MessageDump, 'isMine'> & { isMine: number }>
    return rows.map((row) => ({ ...row, isMine: row.isMine !== 0 }))
  }

  private peers(): PeerDump[] {
    return this.db
      .prepare(
        `SELECT node_id AS nodeId, nick, COALESCE(remark, '') AS remark, company, dept, team,
                avatar, avatar_hash AS avatarHash, host, platform, ip,
                udp_port AS udpPort, tcp_port AS tcpPort,
                profile_rev AS profileRev, caps, ver, first_seen AS firstSeen, last_seen AS lastSeen
         FROM peers ORDER BY last_seen ASC`
      )
      .all() as PeerDump[]
  }

  private groups(): GroupDump[] {
    const rows = this.db
      .prepare(
        `SELECT group_id AS groupId, name, members, rev, updated_by AS updatedBy,
                updated_ts AS updatedTs, creator_ip AS creatorIp,
                creator_id AS creatorId,
                owner_id AS ownerId, admin_ids AS adminIds, avatar_hash AS avatarHash,
                admin_secret_hash AS adminSecretHash, admin_hint AS adminHint,
                description, announce
         FROM groups ORDER BY updated_ts ASC`
      )
      .all() as Array<Omit<GroupDump, 'members' | 'adminIds'> & { members: string; adminIds: string }>
    return rows.map((row) => {
      const members = [...new Set(parseStringArray(row.members))]
      const ownerId = [row.ownerId, row.creatorId, row.updatedBy].find(
        (id): id is string => typeof id === 'string' && members.includes(id)
      ) ?? members[0] ?? ''
      return {
        ...row,
        members,
        ownerId,
        adminIds: [...new Set(parseStringArray(row.adminIds))].filter(
          (id) => id !== ownerId && members.includes(id)
        ),
        description:
          typeof row.description === 'string'
            ? row.description.trim().slice(0, LIMITS.groupDescription)
            : '',
        announce:
          typeof row.announce === 'string'
            ? row.announce.trim().slice(0, LIMITS.groupAnnounce)
            : ''
      }
    })
  }

  private stickers(): StickerDump[] {
    const rows = this.db
      .prepare(
        `SELECT id, path, w, h, animated, sort, added
         FROM stickers ORDER BY sort ASC, added ASC`
      )
      .all() as StickerDump[]
    return rows.map((row) => {
      const archivePath = existingFile(row.path) && this.isManagedMediaPath(row.path)
        ? `media/stickers/${safeName(row.id)}${extname(row.path) || '.bin'}`
        : undefined
      return { ...row, archivePath }
    })
  }

  private transfers(messages: MessageDump[], options?: DataExportOptions): TransferDump[] {
    const { clause, params } = messageWhere(options)
    const scope = clause ? `WHERE msg_id IN (SELECT id FROM messages ${clause})` : ''
    const mediaTransferIds = new Set(
      messages
        .filter((msg) => msg.kind === 'image' || msg.kind === 'sticker')
        .map((msg) => transferIdOf(msg.fileRef))
        .filter((id): id is string => !!id)
    )
    const rows = this.db
      .prepare(
        `SELECT transfer_id AS transferId, msg_id AS msgId, peer_id AS peerId,
                direction, files, status, bytes_done AS bytesDone, total, ts,
                expires_at AS expiresAt
         FROM transfers ${scope} ORDER BY ts ASC`
      )
      .all(...params) as TransferDump[]
    return rows.map((row) => {
      const savedPath = savedPathOf(row.files)
      const archivePath =
        mediaTransferIds.has(row.transferId) &&
        existingFile(savedPath) &&
        this.isManagedMediaPath(savedPath)
          ? `media/transfers/${safeName(row.transferId)}${extname(savedPath) || '.bin'}`
          : undefined
      return { ...row, archivePath }
    })
  }

  private prepareImportStatements(): ImportStatements {
    return {
      peerUpsert: this.db.prepare(
        `INSERT INTO peers
         (node_id, nick, remark, company, dept, team, avatar, avatar_hash, host, platform, ip,
          udp_port, tcp_port, profile_rev, caps, ver, first_seen, last_seen)
         VALUES (@nodeId, @nick, @remark, @company, @dept, @team, @avatar, @avatarHash, @host, @platform, @ip,
                 @udpPort, @tcpPort, @profileRev, @caps, @ver, @firstSeen, @lastSeen)
         ON CONFLICT(node_id) DO UPDATE SET
           nick = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.nick ELSE peers.nick END,
           company = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.company ELSE peers.company END,
           dept = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.dept ELSE peers.dept END,
           team = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.team ELSE peers.team END,
           avatar = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.avatar ELSE peers.avatar END,
           avatar_hash = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.avatar_hash ELSE peers.avatar_hash END,
           host = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.host ELSE peers.host END,
           platform = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.platform ELSE peers.platform END,
           ip = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.ip ELSE peers.ip END,
           udp_port = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.udp_port ELSE peers.udp_port END,
           tcp_port = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.tcp_port ELSE peers.tcp_port END,
           profile_rev = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.profile_rev ELSE peers.profile_rev END,
           caps = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.caps ELSE peers.caps END,
           ver = CASE WHEN excluded.last_seen >= peers.last_seen THEN excluded.ver ELSE peers.ver END,
           first_seen = MIN(peers.first_seen, excluded.first_seen),
           last_seen = MAX(peers.last_seen, excluded.last_seen)`
      ),
      groupUpsert: this.db.prepare(
        `INSERT INTO groups (
           group_id, name, members, rev, updated_by, updated_ts,
           creator_ip, creator_id, owner_id, admin_ids, avatar_hash, admin_secret_hash, admin_hint,
           description, announce
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(group_id) DO UPDATE SET
           name = CASE
             WHEN excluded.rev > groups.rev OR (excluded.rev = groups.rev AND excluded.updated_ts >= groups.updated_ts)
             THEN excluded.name ELSE groups.name END,
           members = CASE
             WHEN excluded.rev > groups.rev OR (excluded.rev = groups.rev AND excluded.updated_ts >= groups.updated_ts)
             THEN excluded.members ELSE groups.members END,
           rev = MAX(groups.rev, excluded.rev),
           updated_by = CASE
             WHEN excluded.rev > groups.rev OR (excluded.rev = groups.rev AND excluded.updated_ts >= groups.updated_ts)
             THEN excluded.updated_by ELSE groups.updated_by END,
           updated_ts = MAX(groups.updated_ts, excluded.updated_ts),
           creator_ip = CASE
             WHEN excluded.rev > groups.rev OR (excluded.rev = groups.rev AND excluded.updated_ts >= groups.updated_ts)
             THEN excluded.creator_ip ELSE groups.creator_ip END,
           creator_id = CASE
             WHEN excluded.rev > groups.rev OR (excluded.rev = groups.rev AND excluded.updated_ts >= groups.updated_ts)
             THEN excluded.creator_id ELSE groups.creator_id END,
           owner_id = CASE
             WHEN excluded.rev > groups.rev OR (excluded.rev = groups.rev AND excluded.updated_ts >= groups.updated_ts)
             THEN excluded.owner_id ELSE groups.owner_id END,
           admin_ids = CASE
             WHEN excluded.rev > groups.rev OR (excluded.rev = groups.rev AND excluded.updated_ts >= groups.updated_ts)
             THEN excluded.admin_ids ELSE groups.admin_ids END,
           avatar_hash = CASE
             WHEN excluded.rev > groups.rev OR (excluded.rev = groups.rev AND excluded.updated_ts >= groups.updated_ts)
             THEN excluded.avatar_hash ELSE groups.avatar_hash END,
           admin_secret_hash = CASE
             WHEN excluded.rev > groups.rev OR (excluded.rev = groups.rev AND excluded.updated_ts >= groups.updated_ts)
             THEN excluded.admin_secret_hash ELSE groups.admin_secret_hash END,
           admin_hint = CASE
             WHEN excluded.rev > groups.rev OR (excluded.rev = groups.rev AND excluded.updated_ts >= groups.updated_ts)
             THEN excluded.admin_hint ELSE groups.admin_hint END,
           description = CASE
             WHEN excluded.rev > groups.rev OR (excluded.rev = groups.rev AND excluded.updated_ts >= groups.updated_ts)
             THEN excluded.description ELSE groups.description END,
           announce = CASE
             WHEN excluded.rev > groups.rev OR (excluded.rev = groups.rev AND excluded.updated_ts >= groups.updated_ts)
             THEN excluded.announce ELSE groups.announce END`
      ),
      groupGet: this.db.prepare('SELECT description, announce, admin_secret_hash AS adminSecretHash, admin_hint AS adminHint FROM groups WHERE group_id = ?'),
      convUpsert: this.db.prepare(
        `INSERT INTO conversations (id, type, peer_or_group_id, last_ts, pinned, muted, mentioned)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           last_ts = MAX(conversations.last_ts, excluded.last_ts),
           pinned = MAX(conversations.pinned, excluded.pinned),
           muted = MAX(conversations.muted, excluded.muted),
           mentioned = MAX(conversations.mentioned, excluded.mentioned)`
      ),
      transferInsert: this.db.prepare(
        `INSERT OR IGNORE INTO transfers
         (transfer_id, msg_id, peer_id, direction, files, status, bytes_done, total, ts, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ),
      mediaFiles: this.db.prepare(
        `SELECT t.files FROM transfers t JOIN messages m ON m.id = t.msg_id
         WHERE t.transfer_id = ? AND t.msg_id = ? AND m.kind IN ('image', 'sticker')
           AND m.status NOT IN ('recalled', 'canceled') AND t.status = 'done'`
      ).pluck(),
      updateMediaFiles: this.db.prepare('UPDATE transfers SET files = ? WHERE transfer_id = ?'),
      stickerInsert: this.db.prepare(
        `INSERT OR IGNORE INTO stickers (id, path, w, h, animated, sort, added)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ),
      stickerPath: this.db.prepare('SELECT path FROM stickers WHERE id = ?').pluck(),
      updateStickerPath: this.db.prepare('UPDATE stickers SET path = ? WHERE id = ?'),
      messageExists: this.db.prepare('SELECT 1 FROM messages WHERE id = ?'),
      messageInsert: this.db.prepare(
        `INSERT INTO messages (id, conv_id, sender_id, is_mine, kind, content, file_ref, reply_to, ts, seq, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ),
      messageFtsInsert: this.db.prepare('INSERT INTO messages_fts (msg_id, text) VALUES (?, ?)'),
      convBump: this.db.prepare('UPDATE conversations SET last_ts = MAX(last_ts, ?) WHERE id = ?'),
      maxMessageSeq: this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM messages')
    }
  }

  private importPeer(peer: PeerDump, statements: ImportStatements): void {
    if (!peer.nodeId || peer.nodeId === this.selfId) return
    statements.peerUpsert.run({
      ...peer,
      avatarHash: isAvatarHash(peer.avatarHash) ? peer.avatarHash : ''
    })
  }

  private importGroup(group: GroupDump, exportedBy: string, statements: ImportStatements): void {
    if (!group.groupId || !group.name) return
    const members = group.members.map((id) => (id === exportedBy ? this.selfId : id))
    const updatedBy = group.updatedBy === exportedBy ? this.selfId : group.updatedBy
    const creatorId = group.creatorId === exportedBy ? this.selfId : group.creatorId
    const normalizedMembers = [...new Set(members)].filter((id) => id.length > 0).slice(0, GROUP_MAX_MEMBERS)
    const importedOwnerId = group.ownerId === exportedBy ? this.selfId : group.ownerId
    const ownerId = [importedOwnerId, creatorId, updatedBy].find(
      (id): id is string => typeof id === 'string' && normalizedMembers.includes(id)
    ) ?? normalizedMembers[0] ?? ''
    const adminIds = [...new Set((group.adminIds ?? []).map((id) =>
      id === exportedBy ? this.selfId : id
    ))].filter((id) => id !== ownerId && normalizedMembers.includes(id))
    const local = statements.groupGet.get(group.groupId) as
      | { description?: unknown; announce?: unknown; adminSecretHash: string; adminHint: string }
      | undefined
    const adminSecretHash = typeof group.adminSecretHash === 'string'
      ? group.adminSecretHash.slice(0, 64) : local?.adminSecretHash ?? ''
    const adminHint = adminSecretHash
      ? (typeof group.adminHint === 'string' ? group.adminHint.slice(0, 40) : local?.adminHint ?? '') : ''
    const description =
      typeof group.description === 'string'
        ? group.description.trim().slice(0, LIMITS.groupDescription)
        : typeof local?.description === 'string'
          ? local.description.trim().slice(0, LIMITS.groupDescription)
          : ''
    const announce =
      typeof group.announce === 'string'
        ? group.announce.trim().slice(0, LIMITS.groupAnnounce)
        : typeof local?.announce === 'string'
          ? local.announce.trim().slice(0, LIMITS.groupAnnounce)
          : ''
    statements.groupUpsert.run(
      group.groupId,
      group.name.slice(0, 64),
      JSON.stringify(normalizedMembers),
      Number.isInteger(group.rev) ? group.rev : 1,
      updatedBy,
      Number.isInteger(group.updatedTs) ? group.updatedTs : Date.now(),
      typeof group.creatorIp === 'string' ? group.creatorIp.slice(0, 45) : '',
      typeof creatorId === 'string' ? creatorId.slice(0, 64) : updatedBy,
      ownerId,
      JSON.stringify(adminIds),
      isAvatarHash(group.avatarHash) ? group.avatarHash : '',
      adminSecretHash,
      adminHint,
      description,
      announce
    )
  }

  private importConv(conv: ConvDump, exportedBy: string, statements: ImportStatements): void {
    const peerId = conv.peerId === exportedBy ? this.selfId : conv.peerId
    const id = conv.id === `single:${exportedBy}` ? `single:${this.selfId}` : conv.id
    statements.convUpsert.run(
      id,
      conv.type === 'group' ? 'group' : 'single',
      peerId,
      conv.lastTs,
      conv.pinned ? 1 : 0,
      conv.muted ? 1 : 0,
      conv.mentioned ? 1 : 0
    )
  }

  private importTransfer(
    transfer: TransferDump,
    entries: Map<string, Buffer>,
    exportedBy: string,
    statements: ImportStatements,
    created: string[]
  ): void {
    if (!transfer.transferId || !transfer.msgId) return
    const media = this.mediaToRestore(entries, transfer.archivePath, `transfer-${transfer.transferId}`)
    const files = rewriteFilesBlob(transfer.files, media?.path ?? null)
    const peerId = transfer.peerId === exportedBy ? this.selfId : transfer.peerId
    const { changes } = statements.transferInsert.run(
      transfer.transferId,
      transfer.msgId,
      peerId,
      transfer.direction === 'in' ? 'in' : 'out',
      files,
      normalizeTransferStatus(transfer.status),
      clampInt(transfer.bytesDone, 0),
      clampInt(transfer.total, 0),
      clampInt(transfer.ts, Date.now()),
      clampInt(transfer.expiresAt, 0)
    )
    if (!media) return
    if (!changes) {
      // 只修复同一条已完成的图片或表情。使用新的受管路径，不写回旧路径或覆盖本机传输状态。
      const current = statements.mediaFiles.get(transfer.transferId, transfer.msgId) as string | undefined
      if (!current || existingFile(savedPathOf(current))) return
      statements.updateMediaFiles.run(rewriteFilesBlob(current, media.path), transfer.transferId)
    }
    writeNewFile(media, created)
  }

  private importSticker(
    sticker: StickerDump,
    entries: Map<string, Buffer>,
    statements: ImportStatements,
    created: string[]
  ): void {
    if (!sticker.id) return
    const media = this.mediaToRestore(entries, sticker.archivePath, `sticker-${sticker.id}`)
    if (!media) return
    const { changes } = statements.stickerInsert.run(
      sticker.id,
      media.path,
      clampInt(sticker.w, 0),
      clampInt(sticker.h, 0),
      sticker.animated ? 1 : 0,
      clampInt(sticker.sort, 0),
      clampInt(sticker.added, Date.now())
    )
    if (!changes) {
      const current = statements.stickerPath.get(sticker.id) as string | undefined
      if (current === undefined || existingFile(current)) return
      statements.updateStickerPath.run(media.path, sticker.id)
    }
    writeNewFile(media, created)
  }

  private importMessage(
    msg: MessageDump,
    exportedBy: string,
    statements: ImportStatements,
    seq: number
  ): boolean {
    if (!msg.id || !msg.convId) return false
    const exists = statements.messageExists.get(msg.id)
    if (exists) return false
    const senderId = msg.senderId === exportedBy ? this.selfId : msg.senderId
    const convId = msg.convId === `single:${exportedBy}` ? `single:${this.selfId}` : msg.convId
    const isMine = senderId === this.selfId || msg.isMine
    const kind = normalizeKind(msg.kind)
    const screen = kind === 'system' ? parseScreenRecord(msg.fileRef) : undefined
    if (screen && screen.phase !== 'ended') {
      const interrupted = { ...screen, phase: 'ended' as const, reason: 'interrupted' as const, endedAt: undefined, durationMs: undefined }
      msg.fileRef = JSON.stringify({ screen: interrupted })
      msg.content = screenRecordText(interrupted, formatTemplate)
    }
    statements.messageInsert.run(
      msg.id,
      convId,
      senderId,
      isMine ? 1 : 0,
      kind,
      msg.content ?? '',
      msg.fileRef ?? null,
      kind === 'text' && typeof msg.replyTo === 'string' && msg.replyTo.length > 0 && msg.replyTo.length <= LIMITS.id
        ? msg.replyTo : null,
      msg.ts,
      seq,
      importedStatus(msg.status, isMine && kind === 'text' && convId.startsWith('single:'))
    )
    const tokens = kind === 'system' ? '' : toFtsTokens(msg.content ?? '')
    if (tokens) statements.messageFtsInsert.run(msg.id, tokens)
    statements.convBump.run(msg.ts, convId)
    return true
  }

  private avatarHashes(
    peers: PeerDump[],
    groups: GroupDump[],
    additional?: string
  ): string[] {
    return [...new Set([
      ...peers.map((peer) => peer.avatarHash),
      ...groups.map((group) => group.avatarHash),
      additional
    ].filter(isAvatarHash))]
  }

  private restoreAvatars(entries: Map<string, Buffer>, hashes: string[]): void {
    if (!this.avatarDir) return
    for (const hash of hashes) {
      const data = entries.get(`media/avatars/${hash}.webp`)
      if (!data || !isValidAvatarBytes(data) || avatarHashOf(data) !== hash) continue
      const target = join(this.avatarDir, `${hash}.webp`)
      const created: string[] = []
      try {
        if (existsSync(target)) {
          const current = readFileSync(target)
          if (isValidAvatarBytes(current) && avatarHashOf(current) === hash) continue
        }
        const temporary = join(this.avatarDir, `${hash}.${randomUUID()}.tmp`)
        writeNewFile({ path: temporary, data }, created)
        renameSync(temporary, target)
      } catch {
        // 单个头像损坏或写入失败不阻断聊天记录导入。
        removeCreatedFiles(created)
      }
    }
  }

  private isManagedMediaPath(path: string | null): path is string {
    return typeof path === 'string' && path.length > 0 && isPathInsideAny(path, this.managedMediaRoots())
  }

  private mediaToRestore(
    entries: Map<string, Buffer>,
    archivePath: string | undefined,
    prefix: string
  ): MediaFile | undefined {
    if (!archivePath) return
    const data = entries.get(archivePath)
    if (!data) return
    const ext = extname(archivePath) || '.bin'
    return { path: join(this.mediaDir, `${safeName(prefix)}-${randomUUID()}${ext}`), data }
  }

  private parseJson<T>(buf: Buffer | undefined): T | null {
    if (!buf) return null
    try {
      return JSON.parse(buf.toString('utf8')) as T
    } catch {
      return null
    }
  }

  private parseJsonl<T>(buf: Buffer | undefined): T[] {
    if (!buf) return []
    return buf
      .toString('utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as T)
  }

  private renderText(messages: MessageDump[]): string {
    return messages
      .map((msg) => `${new Date(msg.ts).toLocaleString(getLanguage())} ${msg.isMine ? tr('我') : msg.senderId}: ${messageLabel(msg)}`)
      .join('\n')
  }

  private renderHtml(messages: MessageDump[]): string {
    const title = tr('茶话间导出-{0}', { 0: new Date().toLocaleString(getLanguage()) })
    const rows = messages
      .map(
        (msg) =>
          `<p><time>${escapeHtml(new Date(msg.ts).toLocaleString(getLanguage()))}</time> <b>${escapeHtml(
            msg.isMine ? tr('我') : msg.senderId
          )}</b>: ${escapeHtml(messageLabel(msg))}</p>`
      )
      .join('\n')
    return `<!doctype html><html lang="${getLanguage()}"><head><meta charset="utf-8"><title>${escapeHtml(
      title
    )}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif;line-height:1.6;max-width:920px;margin:32px auto;color:#1a1a1a}time{color:#777;font-size:12px}p{border-bottom:1px solid #eee;padding:8px 0;white-space:pre-wrap}</style></head><body><h1>${escapeHtml(
      title
    )}</h1>${rows}</body></html>`
  }
}

function writeNewFile(file: MediaFile, created: string[]): void {
  mkdirSync(dirname(file.path), { recursive: true })
  const fd = openSync(file.path, 'wx')
  created.push(file.path)
  try {
    writeFileSync(fd, file.data)
  } finally {
    closeSync(fd)
  }
}

function removeCreatedFiles(paths: string[]): void {
  for (const path of paths) {
    try {
      unlinkSync(path)
    } catch {
      // 个别文件无法移除时继续清理，保留原始导入错误。
    }
  }
}

function importedStatus(status: string, outgoingSingleText: boolean): MessageView['status'] {
  if (status === 'recalled' || status === 'canceled') return status
  // 备份不携带补发队列，换机后不能假定已送达或还能自动补发。
  if (!outgoingSingleText || status === 'sent') return 'sent'
  return status === 'failed' ? 'failed' : 'unconfirmed'
}

function fileId(stat: BigIntStats): string {
  return `${stat.dev}:${stat.ino}`
}

function sourceAccess<T>(read: () => T): T {
  try {
    return read()
  } catch (err) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP', 'EISDIR', 'ENXIO'].includes((err as NodeJS.ErrnoException).code ?? '')) {
      throw new Error('backup-source-changed')
    }
    throw err
  }
}

function* readMedia(path: string, initial: BigIntStats, buffer: Buffer): Iterable<Buffer> {
  function check(current: BigIntStats): void {
    if (fileId(current) !== fileId(initial) || current.size !== initial.size ||
        current.mtimeNs !== initial.mtimeNs || current.ctimeNs !== initial.ctimeNs) {
      throw new Error('backup-source-changed')
    }
  }
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)
  const fd = sourceAccess(() => openSync(path, flags))
  try {
    check(fstatSync(fd, { bigint: true }))
    let remaining = Number(initial.size)
    while (remaining > 0) {
      const size = Math.min(buffer.length, remaining)
      for (let pos = 0; pos < size;) {
        const n = readSync(fd, buffer, pos, size - pos, null)
        if (!n) throw new Error('backup-source-changed')
        pos += n
      }
      yield buffer.subarray(0, size)
      remaining -= size
    }
    check(fstatSync(fd, { bigint: true }))
  } finally {
    closeSync(fd)
  }
}

function jsonlEntry(name: string, rows: unknown[]): ZipSource {
  return {
    name,
    *chunks() {
      let text = rows.length ? '' : '\n'
      for (const row of rows) {
        text += JSON.stringify(row) + '\n'
        if (text.length >= 65536) {
          yield Buffer.from(text)
          text = ''
        }
      }
      if (text) yield Buffer.from(text)
    }
  }
}

function normalizeKind(kind: string): string {
  return kind === 'file' || kind === 'image' || kind === 'sticker' || kind === 'system' || kind === 'pk'
    ? kind
    : 'text'
}

function normalizeTransferStatus(status: string): string {
  return status === 'offering' ||
    status === 'accepted' ||
    status === 'done' ||
    status === 'declined' ||
    status === 'canceled' ||
    status === 'failed' ||
    status === 'expired'
    ? status
    : 'done'
}

function clampInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function transferIdOf(raw: string | null): string | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { transferId?: unknown }
    return typeof parsed.transferId === 'string' && parsed.transferId ? parsed.transferId : null
  } catch {
    return null
  }
}

function parseFilesBlob(raw: string): FilesBlob {
  try {
    const parsed = JSON.parse(raw) as FilesBlob
    return typeof parsed === 'object' && parsed !== null ? parsed : {}
  } catch {
    return {}
  }
}

function savedPathOf(raw: string): string | null {
  const blob = parseFilesBlob(raw)
  return typeof blob.savedPath === 'string' && blob.savedPath ? blob.savedPath : null
}

function rewriteFilesBlob(raw: string, restoredPath: string | null): string {
  const blob = parseFilesBlob(raw)
  if (restoredPath) {
    blob.savedPath = restoredPath
  } else {
    delete blob.savedPath
  }
  return JSON.stringify(blob)
}

function messageWhere(options?: DataExportOptions): { clause: string; params: unknown[] } {
  const where: string[] = []
  const params: unknown[] = []
  if (options?.convId) {
    where.push('conv_id = ?')
    params.push(options.convId)
  }
  if (typeof options?.fromTs === 'number') {
    where.push('ts >= ?')
    params.push(options.fromTs)
  }
  if (typeof options?.toTs === 'number') {
    where.push('ts <= ?')
    params.push(options.toTs)
  }
  return { clause: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '', params }
}

function existingFile(path: string | null | undefined): path is string {
  return typeof path === 'string' && path.length > 0 && existsSync(path)
}

function safeName(input: string): string {
  return input.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 96) || 'media'
}

function escapeHtml(input: string): string {
  return input.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

function fileLabel(msg: MessageDump): string {
  if (!msg.fileRef) return msg.content
  try {
    const ref = JSON.parse(msg.fileRef) as { name?: string }
    return tr('[文件] {0}', { 0: basename(ref.name ?? '') })
  } catch {
    return msg.content
  }
}

function messageLabel(msg: MessageDump): string {
  const screen = msg.kind === 'system' ? parseScreenRecord(msg.fileRef) : undefined
  if (screen) {
    const parts = [screenRecordText(screen)]
    if (screen.startedAt !== undefined) parts.push(`${tr('开始时间')}: ${new Date(screen.startedAt).toLocaleString(getLanguage())}`)
    if (screen.endedAt !== undefined) parts.push(`${tr('结束时间')}: ${new Date(screen.endedAt).toLocaleString(getLanguage())}`)
    if (screen.durationMs !== undefined) parts.push(`${tr('持续时间')}: ${screenDuration(screen.durationMs)}`)
    return parts.join(' · ')
  }
  if (msg.kind === 'system') return messageText({ kind: 'system', text: msg.content, systemRef: parseSystemMessage(msg.fileRef) })
  if (msg.kind === 'image') return tr('[图片]')
  if (msg.kind === 'sticker') return tr('[表情]')
  if (msg.kind === 'file') return fileLabel(msg)
  if (msg.kind === 'pk') {
    const ref = parsePkRef(msg.fileRef)
    return ref ? tr('PK · {0}：{1}', { 0: tr(pkLabel(ref.game)), 1: pkResultText(ref) }) : msg.content
  }
  return msg.content || fileLabel(msg)
}
