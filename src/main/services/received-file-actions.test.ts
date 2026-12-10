import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { accessReceivedFile } from './received-file-actions'

const shell = { openPath: vi.fn(async () => ''), openExternal: vi.fn(async () => {}), showItemInFolder: vi.fn() }
let folder: string
beforeEach(async () => { vi.clearAllMocks(); folder = await mkdtemp(join(tmpdir(), 'teahouse-saved-')) })
afterEach(() => rm(folder, { recursive: true, force: true }))

it('hands the actual received document and its location to the operating system', async () => {
  const path = join(folder, '工作记录 (1) #2.txt')
  await writeFile(path, 'contents')
  expect(await accessReceivedFile(path, 'open', shell)).toBe('ok')
  if (process.platform === 'linux') expect(shell.openExternal).toHaveBeenCalledWith(pathToFileURL(path).href)
  else expect(shell.openPath).toHaveBeenCalledWith(path)
  expect(await accessReceivedFile(path, 'reveal', shell)).toBe('ok')
  expect(shell.showItemInFolder).toHaveBeenCalledWith(path)
  await rm(path)
  expect(await accessReceivedFile(path, 'open', shell)).toBe('missing')
})

it('reveals launchers and symlinks without executing them', async () => {
  const launcher = join(folder, 'example.desktop')
  await writeFile(launcher, '')
  const paths = [launcher]
  if (process.platform !== 'win32') {
    const link = join(folder, 'alias.txt')
    await symlink(launcher, link)
    paths.push(link)
  }
  for (const path of paths) {
    expect(await accessReceivedFile(path, 'open', shell)).toBe('folder-only')
    expect(await accessReceivedFile(path, 'reveal', shell)).toBe('ok')
    expect(shell.showItemInFolder).toHaveBeenCalledWith(path)
  }
  expect(shell.openPath).not.toHaveBeenCalled()
  expect(shell.openExternal).not.toHaveBeenCalled()
})
