import { describe, expect, it } from 'vitest'
import { anchorDelta, listLayout, windowIndices } from './list-layout'

describe('主窗列表布局', () => {
  it('等高行在分数像素、空列表和尾部都有确定的边界', () => {
    const layout = listLayout(Array.from({ length: 1000 }, (_, i) => i), 64)
    expect(layout.top(1000)).toBe(64000)
    expect([-1, 0, 63.9, 64, 63999.9, 64000, 65000].map(layout.indexAt)).toEqual([0, 0, 0, 1, 999, 1000, 1000])
    expect(windowIndices(0, 1, 0, -1)).toEqual([])
    expect(windowIndices(0, 6, 2, -1)).toEqual([0, 1])
  })

  it('标题、联系人和显示更多采用各自的高度，坐标不累计舍入', () => {
    const layout = listLayout([38, 38, 54, 34, 38], height => height)
    expect([0, 1, 2, 3, 4, 5].map(layout.top)).toEqual([0, 38, 76, 130, 164, 202])
    expect([-50, 37.9, 38, 76, 129.9, 130, 164, 202].map(layout.indexAt)).toEqual([0, 0, 1, 2, 2, 3, 4, 5])
  })

  it('滚动时限制挂载数，保留屏外焦点及前后行，边缘不重复', () => {
    for (const focus of [-1, 0, 295, 296, 305, 314, 315, 999]) {
      const rows = windowIndices(300, 310, 1000, focus)
      expect(rows).toEqual([...new Set(rows)].sort((a, b) => a - b))
      expect(rows.length).toBeLessThanOrEqual(21)
      expect(rows[0]).toBeGreaterThanOrEqual(0)
      expect(rows[rows.length - 1]).toBeLessThan(1000)
      for (let i = 300; i < 310; i++) expect(rows).toContain(i)
      if (focus >= 0) {
        for (let i = Math.max(0, focus - 1); i <= Math.min(999, focus + 1); i++) expect(rows).toContain(i)
      }
    }
  })

  it('按稳定 ID 锚定首行，置顶重排保留偏移，位于顶部或首行已消失时不强行跳转', () => {
    const layout = (ids: string[]) => listLayout(ids, id => id === 'group' ? 38 : 54)
    const original = layout(['group', 'a', 'b', 'c'])
    const after = layout(['group', 'c', 'a', 'b'])
    const key = (id: string) => id
    expect(anchorDelta(original, after, 45, key)).toBe(54)
    expect(anchorDelta(after, original, 99, key)).toBe(-54)
    expect(anchorDelta(original, layout(['a', 'b']), 45, key)).toBe(-38)
    expect(anchorDelta(original, after, 0, key)).toBe(0)
    expect(anchorDelta(original, layout([]), 45, key)).toBe(0)
    expect(anchorDelta(original, layout(['group', 'b']), 45, key)).toBe(0)
  })
})
