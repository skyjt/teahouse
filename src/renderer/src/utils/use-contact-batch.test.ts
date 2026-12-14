import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useContactBatch } from './use-contact-batch'

describe('联系人列表分批显示', () => {
  it('兼容分组折叠后恢复首批，展开期间更新名单保留已加载行', async () => {
    const expanded = ref(true)
    const people = shallowRef(Array.from({ length: 51 }, (_, i) => i))
    const batch = useContactBatch(() => people.value, () => expanded.value)
    batch.showMore()
    people.value = [...people.value, 51]
    await nextTick()
    expect(batch.rows.value).toHaveLength(52)
    expanded.value = false
    await nextTick()
    expanded.value = true
    await nextTick()
    expect(batch.rows.value).toHaveLength(40)
    expect(batch.remaining.value).toBe(12)
  })

  it('各分组独立加载，联系人快照变化保留进度，末批不重复', () => {
    const peers = shallowRef(Array.from({ length: 81 }, (_, i) => i))
    const first = useContactBatch(() => peers.value)
    const second = useContactBatch(() => peers.value)
    expect(first.rows.value).toEqual(peers.value.slice(0, 40))
    expect(first.remaining.value).toBe(41)
    first.showMore()
    peers.value = peers.value.slice(1).concat(81, 82)
    expect(first.rows.value).toEqual(peers.value.slice(0, 80))
    expect(first.remaining.value).toBe(2)
    expect(second.rows.value).toHaveLength(40)
    first.showMore()
    expect(first.rows.value).toEqual(peers.value)
    expect(first.remaining.value).toBe(0)
    peers.value = []
    expect(first.rows.value).toEqual([])
    expect(first.remaining.value).toBe(0)
  })

  it('先过滤完整名单，改词或清空时重回列表顶部和首批', async () => {
    const scope = effectScope()
    const peers = Array.from({ length: 5000 }, (_, i) => String(i))
    const query = ref('')
    const matches = vi.fn(() => peers.filter((id) => id.includes(query.value)))
    const batch = scope.run(() => useContactBatch(matches, () => query.value, 20))!
    batch.list.value = { scrollTop: 480 } as HTMLElement
    batch.showMore()
    expect(batch.rows.value).toHaveLength(60)
    expect(batch.remaining.value).toBe(4940)
    expect(matches).toHaveBeenCalledOnce()
    query.value = '4999'
    await nextTick()
    expect(batch.rows.value).toEqual(['4999'])
    expect(batch.list.value.scrollTop).toBe(0)
    query.value = ''
    await nextTick()
    expect(batch.rows.value).toEqual(peers.slice(0, 20))
    expect(batch.remaining.value).toBe(4980)
    expect(matches).toHaveBeenCalledTimes(3)
    scope.stop()
  })

  it('键盘加载后聚焦首个新增联系人，鼠标点击不抢焦点', async () => {
    const peers = Array.from({ length: 81 }, (_, i) => i)
    const batch = useContactBatch(() => peers)
    const focus = vi.fn()
    const row = { matches: () => false, querySelector: () => ({ focus }) }
    batch.list.value = { children: { 40: row, 80: row } } as unknown as HTMLElement
    batch.showMore({ detail: 1 } as MouseEvent)
    await nextTick()
    expect(focus).not.toHaveBeenCalled()
    batch.showMore({ detail: 0 } as MouseEvent)
    await nextTick()
    expect(focus).toHaveBeenCalledOnce()
  })

  it('支持搜索结果行自身就是按钮', async () => {
    const batch = useContactBatch(() => Array.from({ length: 21 }, (_, i) => i), undefined, 20)
    const focus = vi.fn()
    const button = { matches: () => true, focus }
    batch.list.value = { children: { 20: button } } as unknown as HTMLElement
    batch.showMore({ detail: 0 } as MouseEvent)
    await nextTick()
    expect(focus).toHaveBeenCalledOnce()
  })
})
