import type { Shell } from 'electron'
import { lstat } from 'node:fs/promises'
import { extname, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ReceivedFileAction, ReceivedFileResult } from '../../shared/ipc'

// Programs and launchers can still be located in the file manager.
const launchesCode = /\.(?:exe|com|bat|cmd|scr|pif|msi|msc|msp|mst|cpl|hta|reg|inf|lnk|url|scf|website|application|appref-ms|ps1|vbs?|vbe|wsf|wsh|js|jse|jar|sh|bash|csh|fish|zsh|command|app|pkg|desktop|appimage|webloc|workflow|action)$/i

export async function accessReceivedFile(
  path: string | null, action: ReceivedFileAction, shell: Pick<Shell, 'openPath' | 'openExternal' | 'showItemInFolder'>
): Promise<ReceivedFileResult> {
  if (!path || !isAbsolute(path)) return 'missing'
  let entry
  try {
    entry = await lstat(path)
  } catch (err) {
    return ['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '') ? 'missing' : 'failed'
  }
  if (!entry.isFile() && !entry.isSymbolicLink()) return 'missing'
  try {
    if (action === 'reveal') {
      shell.showItemInFolder(path)
      return 'ok'
    }
    if (entry.isSymbolicLink() || launchesCode.test(extname(path)) ||
        (process.platform !== 'win32' && (entry.mode & 0o111) !== 0)) return 'folder-only'
    if (process.platform === 'linux') {
      // On Electron 22 openPath can wait for the launched Linux application to exit.
      await shell.openExternal(pathToFileURL(path).href)
      return 'ok'
    }
    return await shell.openPath(path) === '' ? 'ok' : 'failed'
  } catch {
    return 'failed'
  }
}
