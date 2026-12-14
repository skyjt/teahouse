import { effectScope, nextTick, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { NwtHistoryPage, NwtMessage, NwtMode, NwtView } from '../../../shared/nwt'
import { useNwtHistory } from './use-nwt-history'

const ip = '192.0.2.1'
const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
  vi.unstubAllGlobals()
})

function range(start: number, end: number) {
  return Array.from({ length: end - start + 1 }, (_, i) => start + i)
}

function pendingPage() {
  let finish!: (page: NwtHistoryPage) => void
  const promise = new Promise<NwtHistoryPage>(resolve => { finish = resolve })
  return { promise, finish }
}

async function history(count: number, following = false) {
  const scope = effectScope()
  scopes.push(scope)
  // 会话之间共享 seq，时间戳也不一定有序。
  const data: NwtMessage[] = []
  const view = shallowRef<NwtView>({ mode: 'ipmsg', running: true, error: '', targets: [], peers: [], messages: [] })
  let revision = 0
  function publish(end: number, editRevision = 0) {
    for (const i of range(data.length + 1, end)) {
      data.push({ id: String(i), ip, at: i % 3, state: 'received', text: '消息' + i })
    }
    const contact = { ip, client: 'ipmsg' as const, name: '同事', group: '', online: true, seen: 1 }
    view.value = { ...view.value, history: [{ contact, revision: ++revision, editRevision,
      opened: 1, unread: end, last: data.at(-1), lastReceivedId: data.at(-1)?.id }] }
  }
  function page(before: number | null) {
    const all = data.filter(m => before === null || Number(m.id) * 3 < before)
    const messages = all.slice(-60)
    return { messages, before: all.length > 60 ? Number(messages[0].id) * 3 : null }
  }
  const get = vi.fn(async (_mode: NwtMode, _key: string, before: number | null): Promise<NwtHistoryPage | undefined> => page(before))
  const context = vi.fn(async (_mode: NwtMode, _key: string, id: string): Promise<NwtHistoryPage | undefined> => {
    const index = data.findIndex(m => m.id === id)
    if (index < 0) return
    const messages = data.slice(Math.max(0, index - 25), index + 26)
    return { messages, before: index > 25 ? Number(messages[0].id) * 3 : null }
  })
  vi.stubGlobal('window', { pantry: { getNwtHistory: get, getNwtMessageContext: context } })
  publish(count)
  const result = scope.run(() => useNwtHistory(() => view.value, () => ip, () => following))!
  await nextTick()
  const ids = () => result.messages.value.map(m => Number(m.id))
  return { ...result, ids, view, data, scope, publish, page, get, context }
}

it('其他会话快照更新不重建已展开的历史和定位结果，同一条消息的文件状态仍能更新', async () => {
  const h = await history(180)
  await h.loadOlder()
  const m = { ...h.data[99], file: { name: '文件', state: 'saving' as const, size: 123 } }
  h.view.value = { ...h.view.value, messages: [m] }
  const expanded = h.messages.value
  h.view.value = { ...structuredClone(h.view.value), messages: [structuredClone(m), { ...m, ip: '192.0.2.2' }] }
  expect(h.messages.value).toBe(expanded)
  expect(await h.locate(m.id, () => true)).toBe(true)
  const context = h.messages.value
  h.view.value = structuredClone(h.view.value)
  expect(h.messages.value).toBe(context)
  const saved = { ...m, file: { ...m.file, state: 'saved' as const } }
  h.view.value = { ...h.view.value, messages: [saved] }
  expect(h.messages.value.find(row => row.id === m.id)?.file?.state).toBe('saved')
  await nextTick()
  expect(h.get).toHaveBeenCalledTimes(2)
})

it('本次历史读取失败后，下一次摘要快照仍可重试相同版本', async () => {
  const h = await history(120)
  h.get.mockRejectedValueOnce(new Error('IPC unavailable'))
  h.publish(121)
  await vi.waitFor(() => expect(h.get).toHaveBeenCalledTimes(2))
  expect(h.ids().at(-1)).toBe(120)
  h.view.value = structuredClone(h.view.value)
  await vi.waitFor(() => expect(h.ids().at(-1)).toBe(121))
  expect(h.get).toHaveBeenCalledTimes(3)
})

it('从定位页回到最新时沿用进行中的读取，尾页可见后才允许置读', async () => {
  const h = await history(180, true)
  await h.locate('30', () => true)
  const delayed = pendingPage()
  h.get.mockReturnValueOnce(delayed.promise)
  h.publish(181)
  await nextTick()
  h.leaveContext()
  h.retryLatest()
  expect(h.ids().at(-1)).toBe(180)
  expect(h.caughtUp.value).toBe(false)
  expect(h.canRetryLatest.value).toBe(false)
  delayed.finish(h.page(null))
  await vi.waitFor(() => expect(h.caughtUp.value).toBe(true))
  expect(h.ids()).toEqual(range(122, 181))
  expect(h.get).toHaveBeenCalledTimes(2)
})

it('定位期间尾页不可用，回到最新可主动重试且连点不补发请求', async () => {
  const h = await history(180)
  await h.locate('30', () => true)
  h.get.mockResolvedValueOnce(undefined)
  h.publish(181)
  await vi.waitFor(() => expect(h.get).toHaveBeenCalledTimes(2))
  expect(h.canRetryLatest.value).toBe(false)
  h.leaveContext()
  expect(h.canRetryLatest.value).toBe(true)
  const retry = pendingPage()
  h.get.mockReturnValueOnce(retry.promise)
  h.retryLatest()
  h.retryLatest()
  expect(h.ids().at(-1)).toBe(180)
  expect(h.caughtUp.value).toBe(false)
  retry.finish(h.page(null))
  await vi.waitFor(() => expect(h.caughtUp.value).toBe(true))
  expect(h.ids().at(-1)).toBe(181)
  expect(h.canRetryLatest.value).toBe(false)
  h.retryLatest()
  expect(h.get).toHaveBeenCalledTimes(3)
})

it('定位期间独立上翻，收信跨两页后返回原记录，保留原分页游标', async () => {
  const h = await history(500, true)
  expect(await h.locate('100', () => true)).toBe(true)
  expect(h.context).toHaveBeenCalledWith('ipmsg', ip, '100')
  expect(h.ids()).toEqual(range(75, 125))
  expect(h.caughtUp.value).toBe(false)
  expect(await h.loadOlder()).toBe(true)
  expect(h.ids()).toEqual(range(15, 125))
  h.publish(630)
  await vi.waitFor(() => expect(h.latest.value?.id).toBe('630'))
  expect(h.ids()).toEqual(range(15, 125))
  expect(h.before.value).toBe(15 * 3)
  h.leaveContext()
  expect(h.ids()).toEqual(range(441, 630))
  expect(h.before.value).toBe(441 * 3)
  expect(h.caughtUp.value).toBe(true)
})

it('定位到最后一条也不自动置读，目标不存在或读取失败时不清空当前内容', async () => {
  const h = await history(100)
  expect(await h.locate('100', () => true)).toBe(true)
  expect(h.caughtUp.value).toBe(false)
  expect(await h.locate('404', () => true)).toBe(false)
  h.context.mockRejectedValueOnce(new Error('offline'))
  await expect(h.locate('10', () => true)).rejects.toThrow('offline')
  expect(h.locatedId.value).toBe('100')
  expect(h.ids()).toEqual(range(75, 100))
  h.leaveContext()
  expect(h.ids()).toEqual(range(41, 100))
})

it('快速点选结果、改词和关闭面板会作废旧定位，返回后不接受旧上下文的翻页', async () => {
  const h = await history(500)
  const pending = pendingPage()
  h.context.mockReturnValueOnce(pending.promise)
  const older = h.locate('50', () => true)
  expect(await h.locate('220', () => true)).toBe(true)
  pending.finish(h.page(61 * 3))
  expect(await older).toBe(false)
  expect(await h.locate('300', () => false)).toBe(false)
  expect(h.ids()).toEqual(range(195, 245))
  const loading = h.loadOlder()
  const jump = h.locate('140', () => true)
  h.leaveContext()
  expect(await loading).toBe(false)
  expect(await jump).toBe(false)
  expect(h.ids()).toEqual(range(441, 500))
})

it('切换模式后拒绝同一个 IP 上的旧定位请求', async () => {
  const h = await history(500)
  const jump = h.locate('30', () => true)
  h.view.value = { ...h.view.value, mode: 'native' }
  expect(await jump).toBe(false)
  expect(h.locatedId.value).toBeUndefined()
})

it('上翻时不丢首条，最小化后跨过两整页也能补齐，继续向前翻页无重复', async () => {
  const h = await history(120)
  expect(h.ids()).toEqual(range(61, 120))
  h.publish(121)
  await vi.waitFor(() => expect(h.ids()).toEqual(range(61, 121)))
  expect(h.get).toHaveBeenCalledTimes(2)
  h.publish(251)
  await vi.waitFor(() => expect(h.ids()).toEqual(range(61, 251)))
  expect(h.before.value).toBe(183)
  expect(await h.loadOlder()).toBe(true)
  expect(h.ids()).toEqual(range(1, 251))
  expect(h.before.value).toBeNull()
})

it('跟随最新且没有上翻时只保留尾页，不为后台积压反复读取历史', async () => {
  const h = await history(120, true)
  h.publish(580)
  await vi.waitFor(() => expect(h.ids()).toEqual(range(521, 580)))
  expect(h.get).toHaveBeenCalledTimes(2)
  expect(h.before.value).toBe(521 * 3)
})

it.each([true, false])('上翻和刷新互不作废，先返回旧页 %s', async olderFirst => {
  const h = await history(180)
  const older = pendingPage(), tail = pendingPage()
  const first = h.page(h.before.value)
  h.get.mockReturnValueOnce(older.promise).mockReturnValueOnce(tail.promise)
  const loading = h.loadOlder()
  h.publish(181)
  await nextTick()
  expect(h.loading.value).toBe(true)
  expect(await h.loadOlder()).toBe(false)
  if (olderFirst) {
    older.finish(first)
    expect(await loading).toBe(true)
    tail.finish(h.page(null))
  } else {
    tail.finish(h.page(null))
    await vi.waitFor(() => expect(h.ids().at(-1)).toBe(181))
    older.finish(first)
    expect(await loading).toBe(true)
  }
  await vi.waitFor(() => expect(h.ids()).toEqual(range(61, 181)))
  expect(h.before.value).toBe(183)
  expect(h.loading.value).toBe(false)
})

it('历史页中的文件结果有变化时重读对应区间，新增消息不额外扩大读取范围', async () => {
  const h = await history(420)
  await h.loadOlder()
  h.data[304] = { ...h.data[304], file: { name: '会议记录', state: 'saved', size: 123 } }
  h.publish(421, 2)
  await vi.waitFor(() => expect(h.messages.value[4].file?.state).toBe('saved'))
  expect(h.ids()).toEqual(range(301, 421))
  expect(h.before.value).toBe(301 * 3)
  h.get.mockClear()
  h.publish(422, 2)
  await vi.waitFor(() => expect(h.ids()).toEqual(range(301, 422)))
  expect(h.get).toHaveBeenCalledTimes(1)
})

it('旧页请求尚未返回时文件保存完成，不能再显示请求开始时的状态', async () => {
  const h = await history(180)
  const delayed = pendingPage()
  const original = h.page(h.before.value)
  h.get.mockReturnValueOnce(delayed.promise)
  const loading = h.loadOlder()
  h.data[64] = { ...h.data[64], file: { name: '预算表', state: 'saved', size: 123 } }
  h.publish(180, 2)
  await nextTick()
  await nextTick()
  delayed.finish(original)
  expect(await loading).toBe(true)
  expect(h.messages.value[4].file?.state).toBe('saved')
  expect(h.ids()).toEqual(range(61, 180))
})

it('连续刷新合并读取，尾页追到最新摘要后才允许置读', async () => {
  const h = await history(120)
  const delayed = pendingPage()
  h.get.mockReturnValueOnce(delayed.promise)
  h.publish(121)
  const snapshot = h.page(null)
  await nextTick()
  h.publish(122)
  await nextTick()
  h.publish(123)
  await nextTick()
  expect(h.caughtUp.value).toBe(false)
  expect(h.get).toHaveBeenCalledTimes(2)
  delayed.finish(snapshot)
  await vi.waitFor(() => expect(h.caughtUp.value).toBe(true))
  expect(h.ids()).toEqual(range(61, 123))
  expect(h.get).toHaveBeenCalledTimes(3)
})

it('历史读取暂时不可用时保留已加载的旧记录和实时消息，恢复后不重复', async () => {
  const h = await history(120)
  h.get.mockRejectedValueOnce(new Error('IPC unavailable'))
  h.publish(121)
  h.view.value = { ...h.view.value, messages: h.data.slice(-2) }
  await vi.waitFor(() => expect(h.ids()).toEqual(range(61, 121)))
  expect(h.before.value).toBe(183)
  h.publish(122)
  await vi.waitFor(() => expect(h.ids()).toEqual(range(61, 122)))
})

it('切换协议和卸载后丢弃旧请求，不能覆盖新会话和加载状态', async () => {
  const h = await history(120)
  const delayed = pendingPage()
  h.get.mockReturnValueOnce(delayed.promise)
  const loading = h.loadOlder()
  h.get.mockResolvedValueOnce({ messages: [h.data[10]], before: null })
  h.view.value = { ...h.view.value, mode: 'native' }
  await nextTick()
  delayed.finish(h.page(183))
  expect(await loading).toBe(false)
  expect(h.ids()).toEqual([11])
  expect(h.loading.value).toBe(false)
  const late = pendingPage()
  h.get.mockReturnValueOnce(late.promise)
  h.publish(121)
  await nextTick()
  h.scope.stop()
  late.finish(h.page(null))
  await nextTick()
  expect(h.ids()).toEqual([11])
})
