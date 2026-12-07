import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { readGnomeCopiedFiles } from './clipboard-files'

it('reads a real file-manager selection in order, including empty files, without moving cut files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'teahouse-clipboard-'))
  try {
    const local = join(root, '会议 notes #2.txt'), empty = join(root, 'empty'), dir = join(root, 'folder')
    await writeFile(local, 'Hello')
    await writeFile(empty, '')
    await mkdir(dir)
    const selected = [local, empty, local, dir].map(p => pathToFileURL(p).href)
    for (const action of ['copy', 'cut']) {
      const items = await readGnomeCopiedFiles(Buffer.from([action, ...selected, 'https://example.invalid/a', 'file://example.invalid/b', 'file:///%GG', ''].join('\r\n')))
      expect(items.map(f => [f.name, f.directory])).toEqual([[basename(local), false], ['empty', false], ['folder', true]])
      expect(items.slice(0, 2).map(f => f.size)).toEqual([5, 0])
    }
    expect(await readGnomeCopiedFiles(Buffer.from(local))).toEqual([])
    expect(await readGnomeCopiedFiles(Buffer.from(pathToFileURL(local).href))).toEqual([])
    expect(await readFile(local, 'utf8')).toBe('Hello')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
