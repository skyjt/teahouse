import { inspect } from 'node:util'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Evidence } from './assistant-context'
import { AssistantEmbeddingCache } from './assistant-embedding-cache'
import { embedTexts, type ModelOptions } from './assistant-transport'

vi.mock('./assistant-transport', () => ({ embedTexts: vi.fn() }))
const embed = vi.mocked(embedTexts)
const cache = new AssistantEmbeddingCache()
const opts: ModelOptions = {
  endpoint: { protocol: 'embedding', baseUrl: 'http://local.invalid', model: 'local-model', effort: 'default', adaptive: false },
  apiKey: 'unit-test-key', adapterAddress: undefined, signal: new AbortController().signal, timeoutMs: 4500
}
const a: Evidence = {
  convId: 'conv-a', msgId: 'msg-a', seq: 1, ts: 123, sender: '同事', text: '第一条消息',
  mine: false, conversation: '第一组', kind: 'text'
}
const b = { ...a, convId: 'conv-b', msgId: 'msg-b', text: '第二条消息' }
const c = { ...a, msgId: 'msg-c', text: '第三条消息' }
const ask = (rows: Evidence[], question = '新问题') => cache.vectors(opts, 'self-id', question, rows)
const inputs = () => embed.mock.calls.map(([, texts]) => texts)

beforeEach(() => {
  vi.useFakeTimers()
  embed.mockReset().mockImplementation(async (_, texts) => texts.map((_, i) => [1, i]))
})
afterEach(() => {
  cache.clear()
  vi.useRealTimers()
})

it('只请求问题和未命中的消息，去重后按原候选顺序还原，返回值不会污染缓存', async () => {
  const vectors = await ask([a, b, a])
  expect(vectors).toEqual([[1, 0], [1, 1], [1, 2], [1, 1]])
  vectors[1][0] = NaN
  expect(await ask([b, c, a], '追问')).toEqual([[1, 0], [1, 2], [1, 1], [1, 1]])
  await ask([a, b])
  expect(inputs()).toEqual([['新问题', a.text, b.text], ['追问', c.text], ['新问题']])
  const state = inspect(cache, { depth: 5 })
  for (const secret of ['新问题', a.text, a.convId, a.msgId, 'self-id', opts.apiKey, opts.endpoint.baseUrl]) {
    expect(state).not.toContain(secret)
  }
})

it('按账号、模型、地址、会话、消息、序号、时间和完整正文隔离，截取时不留下孤立的代理项', async () => {
  const prefix = '甲'.repeat(510) + '🙂'
  const row = { ...a, text: prefix + '原文' }
  await ask([row], '乙'.repeat(511) + '🙂')
  expect(inputs()[0]).toEqual(['乙'.repeat(511), prefix])
  for (const change of [{ convId: b.convId }, { msgId: b.msgId }, { seq: 2 }, { ts: 6 }, { text: prefix + '修改' }]) {
    await ask([{ ...row, ...change }])
  }
  await cache.vectors(opts, 'other', '问题', [row])
  for (const change of [{ model: 'other' }, { baseUrl: 'http://other.invalid' }]) {
    await cache.vectors({ ...opts, endpoint: { ...opts.endpoint, ...change } }, 'self-id', '问题', [row])
  }
  expect(inputs().every(texts => texts.length === 2 && texts[1] === prefix)).toBe(true)
  await ask([row], '问\uDC00\uD800题')
  expect(inputs().at(-1)).toEqual(['问题'])
})

it('同名模型切换维度时只补发不匹配的命中项一次，并沿用剩余时限', async () => {
  await ask([a])
  embed.mockImplementationOnce(async () => {
    vi.advanceTimersByTime(1000)
    return [[1, 0, 0], [1, 2, 3]]
  }).mockResolvedValueOnce([[3, 2, 1]]).mockResolvedValueOnce([[0, 1, 0]])
  expect(await ask([a, b])).toEqual([[1, 0, 0], [3, 2, 1], [1, 2, 3]])
  expect(embed.mock.calls[2][0].timeoutMs).toBe(3500)
  await ask([a, b])
  expect(inputs()).toEqual([['新问题', a.text], ['新问题', b.text], [a.text], ['新问题']])
})

it('补发仍变维则整批降级，不重试也不缓存半批结果', async () => {
  await ask([a])
  embed.mockResolvedValueOnce([[1], [2]]).mockResolvedValueOnce([[3, 4, 5]])
  await expect(ask([a, b])).rejects.toThrow(/^format$/)
  expect(embed).toHaveBeenCalledTimes(3)
  await ask([a, b])
  expect(inputs().at(-1)).toEqual(['新问题', b.text])
})

it('超出原时限不再补发，补发期间清空也不能写回', async () => {
  await ask([a])
  embed.mockImplementationOnce(async () => {
    vi.advanceTimersByTime(4500)
    return [[1]]
  })
  await expect(ask([a])).rejects.toThrow(/^timeout$/)
  expect(embed).toHaveBeenCalledTimes(2)
  embed.mockResolvedValueOnce([[1]]).mockImplementationOnce(async () => {
    cache.clear()
    return [[2]]
  })
  await expect(ask([a])).rejects.toThrow(/^cancelled$/)
  await ask([a])
  expect(inputs().at(-1)).toEqual(['新问题', a.text])
})

it('非有限数、极值、零模、空向量和缺项均不能污染下次查询', async () => {
  for (const bad of [[NaN, 1], [Infinity, 0], [1e150, 0], [0, 0], [], [1]]) {
    embed.mockResolvedValueOnce([[1, 0], [1, 1], bad])
    await expect(ask([a, b])).rejects.toThrow(/^format$/)
  }
  embed.mockResolvedValueOnce([[1, 0], [1, 1]])
  await expect(ask([a, b])).rejects.toThrow(/^format$/)
  await ask([a, b])
  expect(inputs().every(texts => texts.length === 3)).toBe(true)
})

it('会话失效时阻止迟到请求回填或补发，其他会话仍可复用', async () => {
  await ask([a, b])
  embed.mockResolvedValueOnce([[1], [2]])
  const pending = ask([a, c])
  cache.invalidate(a.convId)
  await expect(pending).rejects.toThrow(/^cancelled$/)
  await ask([a, b, c])
  expect(inputs()).toEqual([['新问题', a.text, b.text], ['新问题', c.text], ['新问题', a.text, c.text]])
})

it('清空或中止后不接受迟到结果，已取消的请求不发包', async () => {
  const first = ask([a])
  cache.clear()
  await expect(first).rejects.toThrow(/^cancelled$/)
  const controller = new AbortController()
  const cancel = () => cache.vectors({ ...opts, signal: controller.signal }, 'self-id', '新问题', [a])
  const second = cancel()
  controller.abort()
  await expect(second).rejects.toThrow(/^cancelled$/)
  await expect(cancel()).rejects.toThrow(/^cancelled$/)
  await ask([a])
  expect(inputs()).toEqual(Array(3).fill(['新问题', a.text]))
})

it('并发查询中较早的结果不能覆盖较新的向量', async () => {
  let finish!: (vectors: number[][]) => void
  embed.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const pending = ask([a])
  await ask([a])
  finish([[1, 0], [3, 4]])
  await pending
  expect(await ask([a])).toEqual([[1, 0], [1, 1]])
  expect(inputs().at(-1)).toEqual(['新问题'])
})

it('不同会话同时查询都能复用，未涉及的会话失效不影响在途请求', async () => {
  const both = Promise.all([ask([a]), ask([b])])
  cache.invalidate('other')
  await both
  await ask([a, b])
  expect(inputs().at(-1)).toEqual(['新问题'])
})

it('命中会更新最近使用顺序，不延长十分钟的有效期', async () => {
  const rows = Array.from({ length: 512 }, (_, i) => ({ ...a, msgId: String(i), text: String(i) }))
  await ask(rows)
  vi.advanceTimersByTime(9 * 60_000)
  await ask([rows[0]])
  await ask([b])
  await ask(rows.slice(0, 2))
  expect(inputs().at(-1)).toEqual(['新问题', '1'])
  vi.advanceTimersByTime(60_000)
  await ask([rows[0], rows[1], b])
  expect(inputs().at(-1)).toEqual(['新问题', '0'])
  cache.clear()
  expect(vi.getTimerCount()).toBe(0)
})

it('大向量在条数达到上限前按 8 MiB 逐出最久未使用项', async () => {
  const values = Array(4096).fill(1)
  embed.mockImplementation(async (_, texts) => texts.map(() => values))
  const rows = Array.from({ length: 257 }, (_, i) => ({ ...a, msgId: String(i), text: String(i) }))
  await ask(rows)
  await ask(rows.slice(0, 2))
  expect(inputs().at(-1)).toEqual(['新问题', '0'])
})
