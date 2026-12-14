import { randomUUID } from 'node:crypto'
import { closeSync, fstatSync, fsyncSync, openSync, readFileSync, readSync, renameSync, unlinkSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { inflateRawSync } from 'node:zlib'

export interface ZipEntry {
  name: string
  data: Buffer
}

/** 写完一个分块才请求下一个。大文件可在各条目间复用同一个缓冲。 */
export type ZipSource = ZipEntry | { name: string; chunks(buffer: Buffer): Iterable<Buffer> }

const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[i] = c >>> 0
}

function crc32(buf: Buffer, previous = 0): number {
  let crc = previous ^ 0xffffffff
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function dosTime(date = new Date()): { time: number; day: number } {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  return { time, day }
}

export function writeStoreZip(path: string, entries: Iterable<ZipSource>): void {
  const temp = join(dirname(path), `.pantry-${randomUUID()}.tmp`)
  const fd = openSync(temp, 'wx+', 0o600)
  try {
    try {
      writeArchive(fd, entries)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, path)
  } catch (err) {
    try { unlinkSync(temp) } catch { /* 保留原始错误 */ }
    throw err
  }
}

function writeArchive(fd: number, entries: Iterable<ZipSource>): void {
  const scratch = Buffer.allocUnsafe(256 * 1024)
  const central: { header: Buffer; name: Buffer; dataStart: number; size: number; crc: number }[] = []
  const stamp = dosTime()
  let offset = 0
  function write(data: Buffer, at: number): number {
    // 读取端采用 Node 16 readFileSync，不能导入超过 2 GiB - 1 的文件。
    if (at + data.length > 0x7fffffff) throw new Error('zip-too-large')
    for (let pos = 0; pos < data.length;) {
      const n = writeSync(fd, data, pos, data.length - pos, at + pos)
      if (!n) throw new Error('zip-short-write')
      pos += n
    }
    return at + data.length
  }

  for (const entry of entries) {
    if (central.length >= 0xffff) throw new Error('zip-too-many-entries')
    const name = Buffer.from(entry.name, 'utf8')
    const start = offset
    // 预留本地文件头，在最后一个分块后回填 CRC 和大小，兼容旧版本。
    offset = write(name, start + 30)
    const dataStart = offset
    let crc = 0
    for (const chunk of 'data' in entry ? [entry.data] : entry.chunks(scratch)) {
      crc = crc32(chunk, crc)
      offset = write(chunk, offset)
    }
    const size = offset - dataStart
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // UTF-8 file name
    local.writeUInt16LE(0, 8) // store
    local.writeUInt16LE(stamp.time, 10)
    local.writeUInt16LE(stamp.day, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(size, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    write(local, start)

    const dir = Buffer.alloc(46)
    dir.writeUInt32LE(0x02014b50, 0)
    dir.writeUInt16LE(20, 4)
    local.copy(dir, 6, 4, 30) // 本地头和中央目录共用“解压版本”到“扩展字段长度”。
    dir.writeUInt32LE(start, 42)
    central.push({ header: dir, name, dataStart, size, crc })
  }

  const centralStart = offset
  for (const { header, name } of central) {
    offset = write(header, offset)
    offset = write(name, offset)
  }
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(central.length, 8)
  eocd.writeUInt16LE(central.length, 10)
  eocd.writeUInt32LE(offset - centralStart, 12)
  eocd.writeUInt32LE(centralStart, 16)
  offset = write(eocd, offset)
  if (fstatSync(fd).size !== offset) throw new Error('zip-short-write')

  // 在替换旧备份前用同一个缓冲逐项复核写入内容，避免再将整包读回内存。
  for (const entry of central) {
    const end = entry.dataStart + entry.size
    let crc = 0
    for (let pos = entry.dataStart; pos < end;) {
      const n = readSync(fd, scratch, 0, Math.min(end - pos, scratch.length), pos)
      if (!n) throw new Error('zip-short-read')
      crc = crc32(scratch.subarray(0, n), crc)
      pos += n
    }
    if (crc !== entry.crc) throw new Error('zip-verify-failed')
  }
}

export function readZip(path: string): Map<string, Buffer> {
  const buf = readFileSync(path)
  const eocd = findSignature(buf, 0x06054b50, Math.max(0, buf.length - 66000))
  if (eocd < 0) throw new Error('bad-zip:eocd')
  const count = buf.readUInt16LE(eocd + 10)
  let ptr = buf.readUInt32LE(eocd + 16)
  const out = new Map<string, Buffer>()
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) throw new Error('bad-zip:central')
    const method = buf.readUInt16LE(ptr + 10)
    // 流式 ZIP 的本地文件头可将 CRC 留空，以中央目录为准。
    const expectedCrc = buf.readUInt32LE(ptr + 16)
    const compressedSize = buf.readUInt32LE(ptr + 20)
    const size = buf.readUInt32LE(ptr + 24)
    const nameLen = buf.readUInt16LE(ptr + 28)
    const extraLen = buf.readUInt16LE(ptr + 30)
    const commentLen = buf.readUInt16LE(ptr + 32)
    const localOffset = buf.readUInt32LE(ptr + 42)
    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8')
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('bad-zip:local')
    const localNameLen = buf.readUInt16LE(localOffset + 26)
    const localExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const compressed = buf.subarray(dataStart, dataStart + compressedSize)
    let data: Buffer
    if (method === 0) data = Buffer.from(compressed)
    else if (method === 8) {
      try {
        data = inflateRawSync(compressed)
      } catch {
        throw new Error('bad-zip:deflate')
      }
    } else throw new Error('bad-zip:method')
    if (data.length !== size) throw new Error('bad-zip:size')
    if (crc32(data) !== expectedCrc) throw new Error('bad-zip:crc')
    out.set(name, data)
    ptr += 46 + nameLen + extraLen + commentLen
  }
  return out
}

function findSignature(buf: Buffer, sig: number, start: number): number {
  for (let i = buf.length - 4; i >= start; i--) {
    if (buf.readUInt32LE(i) === sig) return i
  }
  return -1
}
