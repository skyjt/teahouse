import { expect, it } from 'vitest'
import { sortShareEntries, type ShareSort } from './share-sort'

const entries = Object.freeze([
  { name: '稿10', size: 1024, isDir: false, mtime: 9 },
  { name: '目录2', size: 0, isDir: true, mtime: 1 },
  { name: '稿2', size: 1024, isDir: false, mtime: 9 },
  { name: '目录10', size: 0, isDir: true, mtime: 2 },
  { name: '稿3', size: 9, isDir: false, mtime: 12 }
])

it.each([
  ['name', 'asc', ['目录2', '目录10', '稿2', '稿3', '稿10']],
  ['name', 'desc', ['目录10', '目录2', '稿10', '稿3', '稿2']],
  ['size', 'asc', ['目录2', '目录10', '稿3', '稿2', '稿10']],
  ['size', 'desc', ['目录2', '目录10', '稿2', '稿10', '稿3']],
  ['mtime', 'asc', ['目录2', '目录10', '稿2', '稿10', '稿3']],
  ['mtime', 'desc', ['目录10', '目录2', '稿3', '稿2', '稿10']]
] satisfies Array<[ShareSort['key'], ShareSort['direction'], string[]]>)(
  '%s %s 保持目录优先，同值按名称自然序展示', (key, direction, expected) => {
    expect(sortShareEntries(entries, { key, direction }).map(e => e.name)).toEqual(expected)
  }
)

it('自然排序相同的文件名按原名确定顺序，避免翻页错位', () => {
  const names = ['a2', 'A2', 'a02'].map(name => ({ ...entries[0], name }))
  expect(sortShareEntries(names, { key: 'name', direction: 'asc' }).map(e => e.name))
    .toEqual(['A2', 'a02', 'a2'])
})
