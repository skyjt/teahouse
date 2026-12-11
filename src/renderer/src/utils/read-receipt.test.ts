import { describe, expect, it } from 'vitest'
import { readReceiptView } from './read-receipt'

describe('已读回执三态（决议 #322）', () => {
  it('群聊零人已读显示未读，不可点', () => {
    expect(readReceiptView([], 3, true)).toMatchObject({ tone: 'unread', label: '未读', clickable: false })
    expect(readReceiptView(undefined, 3, true).tone).toBe('unread')
  })

  it('群聊部分已读显示普通数字并可点开看板（决议 #323）', () => {
    expect(readReceiptView(['a'], 3, true)).toMatchObject({
      tone: 'partial',
      label: '1',
      title: '1人已读',
      clickable: true,
      count: 1
    })
    expect(readReceiptView(['a', 'b'], 3, true).label).toBe('2')
    expect(readReceiptView(['a', 'b', 'c', 'd', 'e'], 9, true).label).toBe('5')
  })

  it('群聊全员已读显示勾态，不再给数字', () => {
    expect(readReceiptView(['a', 'b', 'c'], 3, true)).toMatchObject({
      tone: 'all',
      label: '',
      title: '全部已读',
      clickable: false
    })
  })

  it('单聊只有文字版未读 / 已读', () => {
    expect(readReceiptView([], 1, false)).toMatchObject({ tone: 'unread', label: '未读', clickable: false })
    expect(readReceiptView(['a'], 1, false)).toMatchObject({ tone: 'all', label: '已读', clickable: false })
  })

  it('读者去重后才与分母比较，避免重复 id 误判全部已读', () => {
    expect(readReceiptView(['a', 'a', 'b'], 3, true).tone).toBe('partial')
    expect(readReceiptView(['a', 'b', 'b'], 2, true).tone).toBe('all')
  })

  it('分母为 0（对端不支持或成员全退）不显示标记', () => {
    expect(readReceiptView(['a'], 0, true)).toMatchObject({ tone: 'unread', label: '', title: '未读' })
  })

  it('标记文本只用 ASCII 数字，不依赖取号字符的字形覆盖（决议 #323）', () => {
    const readers = Array.from({ length: 12 }, (_, index) => `peer-${index}`)
    for (let count = 1; count <= 12; count += 1) {
      const view = readReceiptView(readers.slice(0, count), 13, true)
      expect(view.label).toBe(String(count))
      expect(view.label).toMatch(/^[0-9]+$/)
    }
  })
})
