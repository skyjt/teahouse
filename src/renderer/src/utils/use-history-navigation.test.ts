import { effectScope, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { ConversationMessageHit } from '../../../shared/ipc'
import { historyEnterDirection, historyScopeChoices, useHistoryNavigation } from './use-history-navigation'

const active = () => true
it('切换搜索范围不会重排已选项，保留未出现在最近列表的会话', () => {
  const recent = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  for (const selected of [null, 'b', 'a', 'c', 'd']) {
    expect(historyScopeChoices('b', 'a', recent, 'd', selected)).toEqual(['b', 'a', 'c', 'd'])
  }
  expect(historyScopeChoices(null, null, recent, 'a', 'e')).toEqual(['a', 'b', 'c', 'e'])
})

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => { for (const scope of scopes.splice(0)) scope.stop() })

function hit(seq: number): ConversationMessageHit {
  return { convId: 'group:a', msgId: 'm' + seq, seq, ts: seq, kind: 'text',
    senderId: 'a', title: '', snippet: '命中', isMine: false }
}

function pending<T>() {
  let resolve!: (result: T) => void
  const promise = new Promise<T>(finish => { resolve = finish })
  return { promise, resolve }
}

function history() {
  const scope = effectScope()
  scopes.push(scope)
  const results = {
    hits: ref([hit(2), hit(1)]),
    more: ref(false), loading: ref(false),
    loadPage: vi.fn(async () => {}),
    open: vi.fn(async (_hit: ConversationMessageHit, current: () => boolean) => current()),
    located: vi.fn()
  }
  return { ...results, scope, ...scope.run(() => useHistoryNavigation(results))! }
}

it('仅处理单次 Enter 和 Shift+Enter，不干预输入法、组合键及已被消费的事件', () => {
  const key = (extra: Partial<KeyboardEvent> = {}) => ({ key: 'Enter', ...extra } as KeyboardEvent)
  expect(historyEnterDirection(key(), false)).toBe(1)
  expect(historyEnterDirection(key({ shiftKey: true }), false)).toBe(-1)
  expect(historyEnterDirection(key(), true)).toBeUndefined()
  for (const extra of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { defaultPrevented: true },
    { ctrlKey: true }, { altKey: true }, { shiftKey: true, metaKey: true }, { key: 'ArrowDown' }]) {
    expect(historyEnterDirection(key(extra), false)).toBeUndefined()
  }
})

it.each([1, -1] as const)('方向 %s 未选中时打开首条，首尾不循环', async direction => {
  const h = history()
  expect(h.navigation.value).toBeNull()
  expect(await h.step(direction, active)).toBe(true)
  expect(h.navigation.value).toEqual({ convId: 'group:a', msgId: 'm2', index: 1, total: 2 })
  expect(await h.step(-1, active)).toBe(false)
  expect(await h.step(1, active)).toBe(true)
  expect(await h.step(1, active)).toBe(false)
  expect(await h.step(-1, active)).toBe(true)
  expect(h.open.mock.calls.map(([row]) => row.msgId)).toEqual(['m2', 'm1', 'm2'])
  expect(h.loadPage).not.toHaveBeenCalled()
})

it('等待首屏后仅定位一次，丢失输入焦点时不跳转', async () => {
  const h = history()
  h.hits.value = []
  h.loading.value = true
  const first = pending<void>()
  h.loadPage.mockReturnValue(first.promise)
  const requests = [h.step(1, () => false), h.step(1, active), h.step(-1, active)]
  h.hits.value = [hit(3)]
  h.loading.value = false
  first.resolve()
  expect(await Promise.all(requests)).toEqual([false, true, false])
  expect(h.open).toHaveBeenCalledTimes(1)
  expect(h.selected.value).toBe('m3')
})

it('下一页到达之前不显示总数，翻页不重复请求，末页更新总数与会话', async () => {
  const h = history()
  h.more.value = true
  await h.locate(h.hits.value[1])
  expect(h.navigation.value?.total).toBeNull()
  const page = pending<void>()
  h.loadPage.mockImplementation(() => { h.loading.value = true; return page.promise })
  const advance = h.step(1, active)
  expect(await h.step(1, active)).toBe(false)
  h.hits.value.push({ ...hit(0), convId: 'group:b' })
  h.loading.value = h.more.value = false
  page.resolve()
  expect(await advance).toBe(true)
  expect(h.loadPage).toHaveBeenCalledTimes(1)
  expect(h.navigation.value).toEqual({ convId: 'group:b', msgId: 'm0', index: 3, total: 3 })
})

it('翻页期间点击已有结果，以用户选择为准；没有更多记录也不跳到开头', async () => {
  const h = history()
  h.more.value = true
  await h.locate(h.hits.value[1])
  const page = pending<void>()
  h.loadPage.mockReturnValueOnce(page.promise)
  const advance = h.step(1, active)
  await h.locate(h.hits.value[0])
  h.hits.value.push(hit(0))
  page.resolve()
  expect(await advance).toBe(false)
  expect(h.selected.value).toBe('m2')
  await h.locate(h.hits.value[2])
  expect(await h.step(1, active)).toBe(false)
  expect(h.selected.value).toBe('m0')
})

it.each(['reset', 'close', 'click'])('等待上下文时忽略连按，%s 后旧结果与旧错误失效', async action => {
  const h = history()
  const first = pending<boolean>()
  h.open.mockReturnValueOnce(first.promise)
  const advance = h.step(1, active)
  const current = h.open.mock.calls[0][1]
  expect(current()).toBe(true)
  expect(await h.step(1, active)).toBe(false)
  if (action === 'reset') h.resetNavigation()
  if (action === 'close') h.scope.stop()
  if (action === 'click') await h.locate(h.hits.value[1])
  expect(current()).toBe(false)
  first.resolve(action !== 'click')
  expect(await advance).toBe(false)
  expect(h.locationError.value).toBe(false)
  expect(h.locating.value).toBe('')
  expect(h.navigation.value?.msgId).toBe(action === 'click' ? 'm1' : undefined)
  expect(h.located).toHaveBeenCalledTimes(action === 'click' ? 1 : 0)
})

it('定位失败保留已选项，随后重试可成功', async () => {
  const h = history()
  await h.step(1, active)
  h.open.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('IPC'))
  for (let i = 0; i < 2; i++) {
    expect(await h.step(1, active)).toBe(false)
    expect(h.locationError.value).toBe(true)
    expect(h.selected.value).toBe('m2')
  }
  expect(await h.step(1, active)).toBe(true)
  expect(h.locationError.value).toBe(false)
  expect(h.selected.value).toBe('m1')
})
