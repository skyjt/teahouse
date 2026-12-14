import { closeSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readZip, writeStoreZip } from './zip-store'

describe('zip-store', () => {
  let dir: string
  let path: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pantry-zip-'))
    path = join(dir, 'backup.pantry-bak')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('写入并读取 UTF-8 文件名与内容', () => {
    writeStoreZip(path, [
      { name: 'manifest.json', data: Buffer.from('{"ok":true}', 'utf8') },
      { name: '消息.jsonl', data: Buffer.from('你好\n', 'utf8') },
      { name: 'empty.jsonl', data: Buffer.alloc(0) }
    ])
    const entries = readZip(path)
    expect(entries.get('manifest.json')?.toString('utf8')).toBe('{"ok":true}')
    expect(entries.get('消息.jsonl')?.toString('utf8')).toBe('你好\n')
    expect(entries.get('empty.jsonl')).toHaveLength(0)
  })

  it('拒绝后续 store 条目中长度不变且仍能解析的损坏内容', () => {
    writeStoreZip(path, [
      { name: 'manifest.json', data: Buffer.from('{"ok":true}') },
      { name: 'messages.jsonl', data: Buffer.from('{"msg":"hello"}\n') }
    ])
    const zip = readFileSync(path)
    const offset = zip.indexOf('hello')
    expect(offset).toBeGreaterThan(0)
    zip.write('jello', offset)
    writeFileSync(path, zip)
    expect(() => readZip(path)).toThrow('bad-zip:crc')
  })

  it('复用读取缓冲，分块累计 CRC，文件头仍带有实际大小和校验值', () => {
    writeStoreZip(path, [{
      name: 'image',
      *chunks(buffer) {
        for (const digits of ['123', '4567', '89']) {
          buffer.write(digits)
          yield buffer.subarray(0, digits.length)
        }
      }
    }])
    const bytes = readFileSync(path)
    expect(bytes.readUInt32LE(14)).toBe(0xcbf43926)
    expect(bytes.readUInt32LE(18)).toBe(9)
    expect(bytes.readUInt32LE(22)).toBe(9)
    expect(readZip(path).get('image')?.toString()).toBe('123456789')
  })

  it('已写入部分内容后失败，保留旧备份且不留下临时文件', () => {
    writeStoreZip(path, [{ name: 'old', data: Buffer.from('原有内容') }])
    const previous = readFileSync(path)
    expect(() => writeStoreZip(path, [
      { name: 'manifest.json', data: Buffer.from('{}') },
      { name: 'image', *chunks() { yield Buffer.from('partial'); throw new Error('read failed') } }
    ])).toThrow('read failed')
    expect(readFileSync(path)).toEqual(previous)
    expect(readdirSync(dir)).toEqual(['backup.pantry-bak'])
  })

  it('临时文件回读校验失败时不发布备份', () => {
    expect(() => writeStoreZip(path, [{
      name: 'image',
      *chunks() {
        yield Buffer.from('image-content')
        const temp = join(dir, readdirSync(dir)[0])
        const last = readFileSync(temp).length - 1
        const fd = openSync(temp, 'r+')
        try {
          writeSync(fd, Buffer.from('x'), 0, 1, last)
        } finally {
          closeSync(fd)
        }
      }
    }])).toThrow('zip-verify-failed')
    expect(readdirSync(dir)).toEqual([])
  })

  it('按中央目录校验带数据描述符的 deflate 条目，识别解压后等长的损坏内容', () => {
    // Python zipfile 写到不可寻址的流，本地文件头中的 CRC 和长度均为零。
    const zip = Buffer.from(
      'UEsDBBQACAAIAAAAIQAAAAAAAAAAAAAAAAAOAAAAbWVzc2FnZXMuanNvbmyrVsotTleyUspIzcnJV0AilWq5AFBLBwgFwTi/' +
      'FAAAABwAAABQSwECFAMUAAgACAAAACEABcE4vxQAAAAcAAAADgAAAAAAAAAAAAAAgAEAAAAAbWVzc2FnZXMuanNvbmxQSwUG' +
      'AAAAAAEAAQA8AAAAUAAAAAAA',
      'base64'
    )
    writeFileSync(path, zip)
    expect(readZip(path).get('messages.jsonl')?.toString()).toBe('{"msg":"hello hello hello"}\n')
    const dataStart = 30 + 'messages.jsonl'.length
    zip[dataStart + 9] ^= 2 // 解压后变为 "jello jello jello"
    writeFileSync(path, zip)
    expect(() => readZip(path)).toThrow('bad-zip:crc')
    zip[dataStart] |= 6 // 无效的 deflate 块类型
    writeFileSync(path, zip)
    expect(() => readZip(path)).toThrow('bad-zip:deflate')
  })
})
