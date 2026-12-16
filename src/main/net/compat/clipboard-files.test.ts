import { mkdtemp, mkdir, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { IMAGE_INLINE_MAX_EDGE } from '../../../shared/media'
import { NWT_MAX_INLINE_IMAGE_BYTES } from '../../../shared/nwt'
import { readGnomeCopiedFiles } from './clipboard-files'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const selection = (...paths: string[]) => Buffer.from(['copy', ...paths.map(path => pathToFileURL(path).href)].join('\n'))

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

it('previews only supported images with matching content and inline dimensions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'teahouse-clipboard-'))
  try {
    const wide = Buffer.from(png)
    wide.writeUInt32BE(IMAGE_INLINE_MAX_EDGE + 1, 16)
    const files = ['broken.png', 'wide.png', 'mismatch.jpg', 'notes.txt', '截图.PNG'].map(name => join(root, name))
    const contents = ['invalid', wide, png, png, png]
    await Promise.all(files.map((path, i) => writeFile(path, contents[i])))
    const items = await readGnomeCopiedFiles(selection(...files))
    expect(items.map(file => file.path)).toEqual(files)
    expect(items.slice(0, 4).every(file => !file.previewBytes)).toBe(true)
    expect(Buffer.from(items[4].previewBytes!)).toEqual(png)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it.skipIf(process.platform === 'win32')('keeps unreadable previews as files and does not follow symlinks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'teahouse-clipboard-'))
  try {
    const image = join(root, 'photo.png'), link = join(root, 'link.png')
    await writeFile(image, png)
    await symlink(image, link)
    const items = await readGnomeCopiedFiles(selection(link, image))
    expect(items.map(file => file.previewBytes?.byteLength)).toEqual([undefined, png.length])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('limits preview reads across the selection while retaining all attachments', async () => {
  const root = await mkdtemp(join(tmpdir(), 'teahouse-clipboard-'))
  try {
    const files = ['large.png', 'first.png', 'second.png', 'tiny.png'].map(name => join(root, name))
    const size = NWT_MAX_INLINE_IMAGE_BYTES / 2 + 1
    await Promise.all(files.map(path => writeFile(path, png)))
    await truncate(files[0], NWT_MAX_INLINE_IMAGE_BYTES + 1)
    await truncate(files[1], size)
    await truncate(files[2], size)
    const items = await readGnomeCopiedFiles(selection(...files))
    expect(items.map(file => file.previewBytes?.byteLength)).toEqual([undefined, size, undefined, png.length])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
