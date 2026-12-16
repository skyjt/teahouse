import type { ShareEntry } from './protocol'

export interface ShareSort {
  key: 'name' | 'size' | 'mtime'
  direction: 'asc' | 'desc'
}

export function isShareSort(value: unknown): value is ShareSort {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const fields = Object.keys(value)
  if (fields.length !== 2 || !fields.includes('key') || !fields.includes('direction')) return false
  const { key, direction } = value as Partial<ShareSort>
  return (
    (key === 'name' || key === 'size' || key === 'mtime') &&
    (direction === 'asc' || direction === 'desc')
  )
}

let nameOrder: Intl.Collator | undefined

function compareNames(a: string, b: string): number {
  nameOrder ??= new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
  // 文件系统允许 A/a、2/02 共存，自然序相同时用原名确定顺序。
  return nameOrder.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)
}

/** 共享方和本机共用。保留原快照，目录始终排在文件之前。 */
export function sortShareEntries(entries: readonly ShareEntry[], sort: ShareSort): ShareEntry[] {
  const { key, direction } = sort
  const sign = direction === 'asc' ? 1 : -1
  return [...entries].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    if (key === 'name') return sign * compareNames(a.name, b.name)
    if (key === 'mtime' || !a.isDir) {
      const delta = a[key] - b[key]
      if (delta !== 0) return sign * delta
    }
    return compareNames(a.name, b.name)
  })
}
