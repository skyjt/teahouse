export interface VirtualListHandle {
  focusRow(index: number): void
  resetScroll(): void
}

export const contactRowHeight = 54

interface Layout<T> {
  items: readonly T[]
  top(index: number): number
  indexAt(y: number): number
}

// 行高、滚动位置和 ResizeObserver 都使用 CSS 像素。等高列表无需为每一项分配坐标。
export function listLayout<T>(items: readonly T[], height: number | ((item: T) => number)): Layout<T> {
  const count = items.length
  if (typeof height === 'number') {
    return {
      items,
      top: (index: number) => index * height,
      indexAt: (y: number) => Math.min(count, Math.floor(Math.max(0, y) / height))
    }
  }

  const offsets = [0]
  for (const item of items) offsets.push(offsets[offsets.length - 1] + height(item))
  return {
    items,
    top: (index: number) => offsets[index],
    indexAt(y: number): number {
      let lo = 0
      let hi = count
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (offsets[mid + 1] <= y) lo = mid + 1
        else hi = mid
      }
      return lo
    }
  }
}

// 置顶或上下线排序时保留第一条可见记录和行内偏移。位于顶部时直接显示新内容。
export function anchorDelta<T>(old: Layout<T>, current: Layout<T>, y: number, keyOf: (item: T) => string): number {
  if (y <= 0) return 0
  const index = old.indexAt(y)
  if (index === old.items.length) return 0
  const key = keyOf(old.items[index])
  if (index < current.items.length && keyOf(current.items[index]) === key) return current.top(index) - old.top(index)
  const next = current.items.findIndex(item => keyOf(item) === key)
  return next < 0 ? 0 : current.top(next) - old.top(index)
}

// 焦点行可随滚轮离开窗口，保留它和相邻按钮，让 Tab / Shift+Tab 仍按逻辑顺序前进。
export function windowIndices(start: number, end: number, count: number, focus: number): number[] {
  const indices: number[] = []
  const overscan = 4
  const from = Math.max(0, start - overscan)
  const to = Math.min(count, end + overscan)
  if (focus >= 0) {
    for (let i = Math.max(0, focus - 1); i <= focus + 1 && i < from; i++) indices.push(i)
  }
  for (let i = from; i < to; i++) indices.push(i)
  if (focus >= 0) {
    for (let i = Math.max(to, focus - 1); i <= focus + 1 && i < count; i++) indices.push(i)
  }
  return indices
}
