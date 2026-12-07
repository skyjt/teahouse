import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NwtClipboardFile } from '../../../shared/nwt'

/** Some Linux file managers expose only the GNOME copied-files target, which Chromium omits from DataTransfer. */
export async function readGnomeCopiedFiles(data: Buffer): Promise<NwtClipboardFile[]> {
  if (!data.length || data.length > 1024 * 1024) return []
  const [action, ...uris] = data.toString('utf8').replace(/\0$/, '').split(/\r?\n/)
  if (action !== 'copy' && action !== 'cut') return []
  const paths = new Set<string>()
  for (const uri of uris) {
    if (!uri) continue
    try {
      const url = new URL(uri)
      if (url.protocol !== 'file:' || (url.hostname && url.hostname !== 'localhost') || url.search || url.hash) continue
      const path = fileURLToPath(url)
      if (path.length < 2048 && !path.includes('\0')) paths.add(path)
    } catch { /* Skip a malformed entry and keep the other selected files. */ }
    if (paths.size === 100) break
  }
  const files = await Promise.all([...paths].map(async path => {
    try {
      const info = await stat(path)
      if (info.isFile() || info.isDirectory()) return { path, name: basename(path), size: info.size, directory: info.isDirectory() }
    } catch { /* The selection can include a file that has since moved. */ }
    return null
  }))
  return files.filter((file): file is NwtClipboardFile => file !== null)
}
