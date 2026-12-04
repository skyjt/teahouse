import { randomUUID } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { dirname, join } from 'node:path'
import { sanitizeRelPath } from '../../util/sanitize'

export interface OfferedFile { id: number; name: string; size: number }

export function readFileOffers(extension: string): OfferedFile[] {
  const files: OfferedFile[] = []
  const ids = new Set<number>()
  for (const item of extension.split('\x07', 64)) {
    // A doubled colon belongs to the filename. Only regular files (low byte 1) are offered.
    const match = /^(\d{1,10}):((?:[^:\x00-\x1f]|::)+):([\da-f]{1,16}):[\da-f]+:([\da-f]{1,8})(?::|$)/i.exec(item)
    if (!match) continue
    const id = Number(match[1]), size = parseInt(match[3], 16)
    const raw = match[2].replace(/::/g, ':')
    if (ids.has(id) || id > 0xffffffff || !Number.isSafeInteger(size) || (parseInt(match[4], 16) & 0xff) !== 1 || /[/\\]/.test(raw)) continue
    const name = sanitizeRelPath(raw)
    if (name) { ids.add(id); files.push({ id, name, size }) }
  }
  return files
}

/** Commit only a complete stream to the path chosen in the native Save dialog. */
export async function downloadOfferedFile(ip: string, port: number, request: Buffer, size: number, destination: string, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new Error('cancelled')
  const tmp = join(dirname(destination), `.nwt-${randomUUID()}.part`)
  const file = await open(tmp, 'wx', 0o600)
  const socket = createConnection({ host: ip, port })
  const abort = (): void => { socket.destroy(new Error('cancelled')) }
  signal.addEventListener('abort', abort, { once: true })
  let committed = false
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
    await rename(tmp, destination)
    committed = true
  } finally {
    signal.removeEventListener('abort', abort)
    socket.destroy()
    await file.close()
    if (!committed) await rm(tmp, { force: true })
  }
}
