import { createHash, randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import type { DataExportOptions } from '../../shared/ipc'
import { inspectImageMetadata, isInlineImageMetadata } from '../../shared/image-metadata'
import {
  isNwtGroup,
  nwtKey,
  nwtMessageKey,
  NWT_MAX_INLINE_IMAGE_BYTES,
  nwtNoticeText,
  validNwtLinkRanges,
  type NwtContact,
  type NwtMessage,
  type NwtMode
} from '../../shared/nwt'
import type { AppDatabase } from '../store/db'
import { NwtHistory } from '../store/nwt-history'
import type { ZipSource } from '../util/zip-store'

interface ContactDump {
  mode: NwtMode
  contact: NwtContact
  opened: number
  pinned?: boolean
  muted?: boolean
  hidden?: boolean
  readId?: string
}
interface MessageDump {
  mode: NwtMode
  message: NwtMessage
}
interface Dump {
  contacts: ContactDump[]
  messages: MessageDump[]
}
const archiveName = 'nwt/history.json'
const uid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value)
const modeIsValid = (value: unknown) => value === 'ipmsg' || value === 'native'
const qualified = (mode: NwtMode, key: string) => mode + '/' + key
const dataName = (digest: string) => 'nwt/media/' + digest

export function exportNwtHistory(db: AppDatabase, scope?: DataExportOptions): Dump {
  if (scope?.convId && !scope.convId.startsWith('compat:')) return { contacts: [], messages: [] }
  const filter: string[] = [],
    params: (string | number)[] = []
  if (scope?.convId) {
    filter.push('conversation=?')
    params.push(scope.convId.slice(7))
  }
  if (scope?.fromTs !== undefined) {
    filter.push("json_extract(payload,'$.at')>=?")
    params.push(scope.fromTs)
  }
  if (scope?.toTs !== undefined) {
    filter.push("json_extract(payload,'$.at')<=?")
    params.push(scope.toTs)
  }
  const select =
    'SELECT seq,mode,conversation,payload FROM nwt_messages ' +
    (filter.length ? 'WHERE ' + filter.join(' AND ') : '') +
    ' ORDER BY seq'
  const all = db.prepare('SELECT mode,key,profile,opened,read_seq,pinned,muted,hidden FROM nwt_contacts').all() as {
    mode: NwtMode
    key: string
    profile: string
    opened: number
    read_seq: number
    pinned: number
    muted: number
    hidden: number
  }[]
  const contacts = new Map(
    all.map((c) => [
      qualified(c.mode, c.key),
      {
        dump: { mode: c.mode, contact: JSON.parse(c.profile), opened: c.opened,
          ...(c.pinned ? { pinned: true } : {}), ...(c.muted ? { muted: true } : {}), ...(c.hidden ? { hidden: true } : {}) } as ContactDump,
        read: c.read_seq,
        included:
          !filter.length ||
          (scope?.convId === 'compat:' + c.key && scope.fromTs === undefined && scope.toTs === undefined)
      }
    ])
  )
  const messages: MessageDump[] = []
  for (const row of db.prepare(select).iterate(...params) as Iterable<{
    mode: NwtMode
    seq: number
    conversation: string
    payload: string
  }>) {
    const message: NwtMessage = JSON.parse(row.payload)
    messages.push({ mode: row.mode, message })
    const c = contacts.get(qualified(row.mode, row.conversation))
    if (c) {
      c.included = true
      if (row.seq <= c.read && message.state === 'received') c.dump.readId = message.id
    }
  }
  return { contacts: [...contacts.values()].filter((c) => c.included).map((c) => c.dump), messages }
}

function mediaDigests(dump: Dump): Set<string> {
  const digests = new Set<string>()
  for (const { contact } of dump.contacts)
    if (!isNwtGroup(contact) && uid(contact.avatarDigest)) digests.add(contact.avatarDigest)
  for (const { message } of dump.messages)
    for (const p of message.parts ?? []) {
      if (p.kind === 'image' && p.state === 'ready') digests.add(p.key.slice(33))
    }
  return digests
}

export function appendNwtBackup(db: AppDatabase, dump: Dump, entries: ZipSource[]): number {
  if (!dump.contacts.length && !dump.messages.length) return 0
  const sizeOf = db.prepare('SELECT length(bytes) FROM nwt_media WHERE digest=?').pluck()
  const media = db.prepare('SELECT bytes FROM nwt_media WHERE digest=?').pluck()
  let count = 0
  for (const digest of mediaDigests(dump)) {
    const size = sizeOf.get(digest)
    if (size === undefined) continue
    entries.push({
      name: dataName(digest),
      *chunks() {
        const bytes = media.get(digest) as Buffer | undefined
        if (!bytes || bytes.length !== size || createHash('md5').update(bytes).digest('hex') !== digest) {
          throw new Error('backup-source-changed')
        }
        yield bytes
      }
    })
    count++
  }
  entries.push({
    name: archiveName,
    *chunks() {
      yield Buffer.from('{"contacts":' + JSON.stringify(dump.contacts) + ',"messages":[')
      let text = ''
      for (const [i, row] of dump.messages.entries()) {
        text += (i ? ',' : '') + JSON.stringify(row)
        if (text.length >= 65536) {
          yield Buffer.from(text)
          text = ''
        }
      }
      yield Buffer.from(text + ']}')
    }
  })
  return count
}

function validContact(c: NwtContact, mode: NwtMode): boolean {
  if (!c || typeof c !== 'object' || typeof c.name !== 'string' || c.name.length > 512) return false
  if (isNwtGroup(c))
    return (
      mode === 'native' &&
      c.kind === 'group' &&
      uid(c.id) &&
      uid(c.owner) &&
      ['invited', 'waiting', 'joined', 'left'].includes(c.state) &&
      Array.isArray(c.members) &&
      c.members.every((m) => m && uid(m.id) && typeof m.name === 'string' && m.name.length <= 512)
    )
  return (
    typeof c.ip === 'string' &&
    (isIP(c.ip) === 4 || (c.ip === '' && uid(c.uid))) &&
    (c.uid === undefined || (mode === 'native' && uid(c.uid))) &&
    ['nwt', 'ipmsg', 'unknown'].includes(c.client) &&
    typeof c.group === 'string'
  )
}

function validMessage(m: NwtMessage): boolean {
  return (
    m &&
    typeof m === 'object' &&
    typeof m.id === 'string' &&
    m.id.length > 0 &&
    m.id.length <= 4096 &&
    typeof m.ip === 'string' &&
    typeof m.text === 'string' &&
    Number.isSafeInteger(m.at) &&
    m.at >= 0 &&
    (m.conversation === undefined || typeof m.conversation === 'string') &&
    (m.sender === undefined || typeof m.sender === 'string') &&
    (m.notice === undefined || Object.prototype.hasOwnProperty.call(nwtNoticeText, m.notice)) &&
    ['received', 'sent', 'partial', 'pending', 'acknowledged', 'unconfirmed', 'failed'].includes(m.state) &&
    (!m.file ||
      (typeof m.file.name === 'string' &&
        Number.isSafeInteger(m.file.size) &&
        m.file.size >= 0 &&
        [
          'offered',
          'waiting',
          'saving',
          'saved',
          'served',
          'failed',
          'expired',
          'declined',
          'declining',
          'cancelled'
        ].includes(m.file.state))) &&
    (!m.parts ||
      (Array.isArray(m.parts) &&
        m.parts.length <= 256 &&
        m.parts.every(
          (p) =>
            p &&
            (p.kind === 'unavailable' ||
              (p.kind === 'text' && typeof p.text === 'string' &&
                (p.linkRanges === undefined || validNwtLinkRanges(p.text, p.linkRanges))) ||
              (p.kind === 'image' &&
                /^[a-f0-9]{32}\/[a-f0-9]{32}$/.test(p.key) &&
                ['loading', 'ready', 'failed'].includes(p.state)))
        )))
  )
}

/** Merge by protocol identity and message ID. A backup contains history, never live peers or transferable offers. */
export function importNwtBackup(db: AppDatabase, entries: Map<string, Buffer>) {
  const bytes = entries.get(archiveName)
  const result = { imported: 0, skipped: 0 }
  if (!bytes) return result
  const dump: Dump = JSON.parse(bytes.toString('utf8'))
  if (!Array.isArray(dump.contacts) || !Array.isArray(dump.messages)) throw Error('bad-backup:nwt')
  const histories = { native: new NwtHistory(db, 'native'), ipmsg: new NwtHistory(db, 'ipmsg') }
  const keys = new Set<string>()
  const existing = db.prepare('SELECT 1 FROM nwt_contacts WHERE mode=? AND key=?')
  const open = db.prepare('UPDATE nwt_contacts SET opened=max(opened,?) WHERE mode=? AND key=?')
  for (const c of dump.contacts) {
    if (!modeIsValid(c.mode) || !validContact(c.contact, c.mode)) throw Error('bad-backup:nwt-contact')
    const key = nwtKey(c.contact)
    keys.add(qualified(c.mode, key))
    if (!existing.get(c.mode, key)) {
      const history = histories[c.mode]
      history.contact(c.contact)
      for (const setting of ['pinned', 'muted', 'hidden'] as const) {
        if (c[setting] === true) history.setChatSetting(key, setting, true)
      }
    }
    if (Number.isSafeInteger(c.opened) && c.opened > 0) open.run(c.opened, c.mode, key)
  }
  for (const m of dump.messages) {
    if (!modeIsValid(m.mode) || !validMessage(m.message) || !keys.has(qualified(m.mode, nwtMessageKey(m.message))))
      throw Error('bad-backup:nwt-message')
  }
  const avatarDigests = new Set(
    dump.contacts.flatMap(({ contact }) =>
      !isNwtGroup(contact) && contact.avatarDigest ? [contact.avatarDigest] : []
    )
  )
  for (const digest of mediaDigests(dump)) {
    const data = entries.get(dataName(digest))
    if (!data) continue
    const meta = data.length <= NWT_MAX_INLINE_IMAGE_BYTES && inspectImageMetadata(data)
    if (!meta || !isInlineImageMetadata(meta) || createHash('md5').update(data).digest('hex') !== digest)
      throw Error('bad-backup:nwt-media')
    const avatar =
      avatarDigests.has(digest) &&
      data.length <= 128 * 1024 &&
      !meta.animated &&
      meta.width <= 512 &&
      meta.height <= 512
    histories.native.storeMedia(digest, data, 'image/' + meta.format, avatar)
  }
  for (const { mode, message } of dump.messages) {
    const history = histories[mode]
    if (history.get(message.id)) {
      result.skipped++
      continue
    }
    if (message.state === 'pending') message.state = 'unconfirmed'
    if (message.file && ['offered', 'waiting', 'saving', 'declining', 'failed'].includes(message.file.state))
      message.file.state = 'expired'
    for (const p of message.parts ?? [])
      if (p.kind === 'image') {
        p.viewerId = 'nwt-img-' + randomUUID()
        if (history.hasMedia(p.key)) {
          p.state = 'ready'
          delete p.reason
        } else if (p.state !== 'failed') {
          p.state = 'failed'
          p.reason = 'transfer'
        }
      }
    history.add(message, false)
    result.imported++
  }
  for (const c of dump.contacts)
    if (typeof c.readId === 'string') histories[c.mode].markRead(nwtKey(c.contact), c.readId)
  if (histories.native.failed || histories.ipmsg.failed) throw Error('bad-backup:nwt-write')
  return result
}
