import iconv from 'iconv-lite'

export const IPMSG = {
  entry: 1, exit: 2, answer: 3, message: 32, receipt: 33, discard: 49, getFile: 96, releaseFiles: 97, vendorDecline: 230, vendorCancel: 232,
  check: 0x100, secret: 0x200, broadcast: 0x400, multicast: 0x800, autoReply: 0x2000, password: 0x8000, file: 0x200000, encrypted: 0x400000,
  utf8: 0x800000, supportsUtf8: 0x1000000
} as const
export const IPMSG_PORT = 2425
const MAX_DATAGRAM = 32768

export interface IpmsgPacket {
  version: string
  number: string
  user: string
  host: string
  command: number
  body: string
  group: string
  deviceId?: string
}

export function readIpmsg(bytes: Buffer): IpmsgPacket | null {
  if (!bytes.length || bytes.length > MAX_DATAGRAM) return null
  // Only the five header delimiters are structural. Message text may contain colons.
  const fields: Buffer[] = []
  let start = 0
  for (let index = 0; index < 5; index++) {
    const end = bytes.indexOf(58, start)
    if (end < 0 || end - start > 256) return null
    fields.push(bytes.subarray(start, end))
    start = end + 1
  }
  const [version, number, , , rawCommand] = fields.map(field => field.toString('latin1'))
  if (version === '5@shiyeline' && rawCommand !== String(IPMSG.vendorDecline)) return null
  if (!(version === '5@shiyeline' || /^1(?:[@_][\x21-\x7e]{1,150})?$/.test(version)) || !/^\d{1,20}$/.test(number) || !/^\d{1,10}$/.test(rawCommand)) return null
  const command = Number(rawCommand)
  if (command > 0xffffffff) return null
  const encoding = command & IPMSG.utf8 ? 'utf8' : 'gbk'
  const decode = (field: Buffer): string => iconv.decode(field, encoding)
  const [body, group = '', id = ''] = decode(bytes.subarray(start)).split('\0', 3)
  const mode = command & 0xff
  const vendorPresence = version.toLowerCase() === '1@shiyeline' && (mode === IPMSG.entry || mode === IPMSG.answer)
  return { version, number, user: decode(fields[2]), host: decode(fields[3]), command, body, group,
    ...(vendorPresence && /^[0-9a-f]{32}$/i.test(id) ? { deviceId: id.toLowerCase() } : {}) }
}

export function writeIpmsg(number: string, user: string, host: string, command: number, body: string, group?: string): Buffer {
  const clean = (s: string): string => s.replace(/[:\x00-\x1f]/g, '_').slice(0, 64)
  const encoding = command & IPMSG.utf8 ? 'utf8' : 'gbk'
  const content = `1:${number}:${clean(user)}:${clean(host)}:${command}:${body}\0${group === undefined ? '' : group + '\0'}`
  return iconv.encode(content, encoding)
}

export function textEncodingError(text: unknown, utf8: boolean): 'invalid-text' | 'encoding' | null {
  if (typeof text !== 'string' || !text.trim() || text.includes('\0') || text.length > 4096) return 'invalid-text'
  const encoding = utf8 ? 'utf8' : 'gbk'
  const bytes = iconv.encode(text, encoding)
  if (bytes.length > 4096) return 'invalid-text'
  return iconv.decode(bytes, encoding) === text ? null : 'encoding'
}
