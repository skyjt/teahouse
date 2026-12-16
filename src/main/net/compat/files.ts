import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, link, open, rename, rm } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { dirname, join, parse } from 'node:path'
import { sanitizeRelPath } from '../../util/sanitize'

export interface OfferedFile { id: number; name: string; size: number }

export function inspectFileOffers(extension: string): { files: OfferedFile[]; ids: number[]; complete: boolean } {
  const files: OfferedFile[] = []
  const ids = new Set<number>()
  const entries = extension.split('\x07')
  if (entries.at(-1) === '') entries.pop()
  for (const item of entries.slice(0, 64)) {
    // A doubled colon belongs to the filename. Only regular files (low byte 1) are offered.
    const match = /^(\d{1,10}):((?:[^:\x00-\x1f]|::)+):([\da-f]{1,16}):[\da-f]+:([\da-f]{1,8})(?::|$)/i.exec(item)
    if (!match) continue
    const id = Number(match[1]), size = parseInt(match[3], 16)
    const raw = match[2].replace(/::/g, ':')
    if (ids.has(id) || id > 0xffffffff) continue
    ids.add(id)
    if (!Number.isSafeInteger(size) || (parseInt(match[4], 16) & 0xff) !== 1 || /[/\\]/.test(raw)) continue
    const name = sanitizeRelPath(raw)
    if (name) files.push({ id, name, size })
  }
  return { files, ids: [...ids], complete: files.length > 0 && files.length === entries.length }
}

async function publishUnused(temp: string, destination: string): Promise<string> {
  const { dir, name, ext } = parse(destination)
  for (let i = 0; i < 128; i++) {
    const path = i ? join(dir, name + ' (' + i + ')' + ext) : destination
    try {
      try { await link(temp, path) } catch (err) {
        if (!['EPERM', 'EOPNOTSUPP', 'ENOSYS'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
        await copyFile(temp, path, constants.COPYFILE_EXCL)
      }
      return path
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  throw new Error('no-unused-filename')
}

/** Commit a complete stream and return the actual local filename. */
export async function downloadOfferedFile(ip: string, port: number, request: Buffer, size: number, destination: string, signal: AbortSignal, keepBoth = false, localAddress?: string): Promise<string> {
  if (signal.aborted) throw new Error('cancelled')
  const tmp = join(dirname(destination), `.nwt-${randomUUID()}.part`)
  const file = await open(tmp, 'wx', 0o600)
  const socket = createConnection({ host: ip, port, localAddress })
  const abort = (): void => { socket.destroy(new Error('cancelled')) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    socket.setTimeout(30000, () => socket.destroy(new Error('transfer-timeout')))
    // socket.write queues the request until connect. Iteration observes connect and read errors.
    socket.write(request)
    if (signal.aborted) abort()
    let count = 0
    for await (const chunk of socket) {
      count += chunk.length
      if (count > size) throw new Error('long-transfer')
      await file.writeFile(chunk)
      if (count === size) break
    }
    if (signal.aborted || count !== size) throw new Error('incomplete-transfer')
    await file.close()
    if (signal.aborted) throw new Error('cancelled')
    if (keepBoth) return await publishUnused(tmp, destination)
    await rename(tmp, destination)
    return destination
  } finally {
    signal.removeEventListener('abort', abort)
    socket.destroy()
    await file.close()
    await rm(tmp, { force: true })
  }
}
