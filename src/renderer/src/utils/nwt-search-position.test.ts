import { expect, it } from 'vitest'
import { centerNwtHit, nwtHitBubbleId } from './nwt-search-position'

it('图文命中后面的文字段，文件按整张卡片定位', () => {
  const bubbles = [
    { id: 'previous', text: '评审' },
    { id: 'm/0', sourceId: 'm', text: '方案' },
    { id: 'm/1', sourceId: 'm', text: '' },
    { id: 'm/2', sourceId: 'm', text: '评审 V2' },
    { id: 'f', text: '', file: { name: '评审.pdf' } }
  ]
  expect(nwtHitBubbleId(bubbles, 'm', 'v2')).toBe('m/2')
  expect(nwtHitBubbleId(bubbles, 'm', '')).toBe('m/0')
  expect(nwtHitBubbleId(bubbles, 'f', '评审')).toBe('f')
})

it('两张图片延迟撑高后仍居中定位，用户上翻则保留手动位置', () => {
  let offset = 1200
  const el = {
    scrollTop: 0, clientHeight: 648, parentElement: { clientHeight: 550 }, contains: () => true,
    getBoundingClientRect: () => ({ top: 84 })
  } as unknown as HTMLElement
  const row = {
    offsetHeight: 60, getBoundingClientRect: () => ({ top: 84 + offset - el.scrollTop })
  } as HTMLElement
  const anchor = centerNwtHit(el, row)
  expect(el.scrollTop).toBe(955)
  for (let i = 0; i < 2; i++) {
    offset += 240
    anchor.align()
    expect(row.getBoundingClientRect().top).toBe(84 + 245)
    expect(anchor.moved()).toBe(false)
  }
  el.scrollTop = 400
  expect(anchor.moved()).toBe(true)
  offset += 240
  anchor.align()
  expect(el.scrollTop).toBe(400)
})
