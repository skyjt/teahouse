import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { constants } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { imageExtensionMatchesMetadata, inspectImageMetadata, isInlineImageMetadata } from '../../../shared/image-metadata'
import { IMAGE_FILE_EXTENSIONS } from '../../../shared/media'
import { NWT_MAX_INLINE_IMAGE_BYTES, type NwtClipboardFile } from '../../../shared/nwt'

/** Some Linux file managers expose only the GNOME copied-files target, which Chromium omits from DataTransfer. */
export async function readGnomeCopiedFiles(data: Buffer): Promise<NwtClipboardFile[]> {
  if (!data.length || data.length > 1024 * 1024) return []
  const [action, ...uris] = data.toString('utf8').replace(/\0$/, '').split(/\r?\n/)
  if (action !== 'copy' && action !== 'cut') return []
  return filesFromUrls(uris)
}

const run = promisify(execFile)

/** Read Finder's list of file URLs through AppKit, without launching or scripting Finder. */
export async function readMacCopiedFiles(): Promise<NwtClipboardFile[]> {
  const script = `ObjC.import('AppKit');
    const board = $.NSPasteboard.generalPasteboard;
    const items = board.pasteboardItems;
    const urls = [];
    for (let i = 0; i < Math.min(100, items.count); i++) {
      const url = ObjC.unwrap(items.objectAtIndex(i).stringForType('public.file-url'));
      if (typeof url === 'string') urls.push(url);
    }
    if (!urls.length) {
      const paths = ObjC.deepUnwrap(board.propertyListForType('NSFilenamesPboardType'));
      if (Array.isArray(paths)) for (const path of paths.slice(0, 100)) {
        if (typeof path === 'string' && path.startsWith('/')) urls.push(ObjC.unwrap($.NSURL.fileURLWithPath(path).absoluteString));
      }
    }
    JSON.stringify(urls)`
  const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { timeout: 5000, maxBuffer: 1024 * 1024 })
  const urls: unknown = JSON.parse(stdout)
  return Array.isArray(urls) ? filesFromUrls(urls.filter((u): u is string => typeof u === 'string')) : []
}

async function filesFromUrls(uris: string[]): Promise<NwtClipboardFile[]> {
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
  const selected = files.filter((file): file is NwtClipboardFile => file !== null)
  // Reserve the read budget in clipboard order. Failed previews stay as ordinary files.
  let remaining = NWT_MAX_INLINE_IMAGE_BYTES
  await Promise.allSettled(selected.map(async file => {
    if (file.directory || file.size <= 0 || file.size > remaining) return
    const extension = extname(file.name).toLowerCase()
    if (!IMAGE_FILE_EXTENSIONS.some(ext => ext === extension)) return
    remaining -= file.size
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)
    const handle = await open(file.path, flags)
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.size !== file.size) return
      const bytes = new Uint8Array(file.size)
      const { bytesRead } = await handle.read(bytes, 0, file.size, 0)
      if (bytesRead !== file.size) return
      const metadata = inspectImageMetadata(bytes)
      if (isInlineImageMetadata(metadata) && imageExtensionMatchesMetadata(extension, metadata)) {
        file.previewBytes = bytes.buffer
      }
    } finally {
      await handle.close()
    }
  }))
  return selected
}
