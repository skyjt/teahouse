import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssistantEmbeddingRetry } from './assistant-embedding-retry'

describe('向量服务故障回退', () => {
  const signal = new AbortController().signal
  const success = async () => [[1, 0]]
  const failure = async () => { throw new Error('network') }
  let retry: AssistantEmbeddingRetry

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] })
    retry = new AssistantEmbeddingRetry()
  })
  afterEach(() => { vi.useRealTimers() })

  it('单次快速故障后立即重试，连续故障暂停 30 秒，恢复后重新计数', async () => {
    expect(await retry.run(signal, failure)).toEqual([])
    expect(retry.offline).toBe(true)
    expect(await retry.run(signal, success)).toEqual([[1, 0]])
    expect(retry.offline).toBe(false)
    const fail = vi.fn(failure)
    for (let i = 0; i < 3; i++) await retry.run(signal, fail)
    expect(fail).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(29_999)
    expect(await retry.run(signal, success)).toEqual([])
    vi.advanceTimersByTime(1)
    expect(fail).toHaveBeenCalledTimes(2)
    expect(await retry.run(signal, success)).toEqual([[1, 0]])
  })

  it.each(['timeout', 'rate', 'slow'])('%s 首次失败就暂停，到期只放行一次前台重试', async reason => {
    await retry.run(signal, async () => {
      if (reason === 'slow') vi.advanceTimersByTime(1000)
      throw new Error(reason)
    })
    const load = vi.fn(success)
    expect(await retry.run(signal, load)).toEqual([])
    vi.advanceTimersByTime(30_000)
    expect(load).not.toHaveBeenCalled()
    const first = retry.run(signal, load)
    const second = retry.run(signal, load)
    expect(await first).toEqual([[1, 0]])
    expect(await second).toEqual([])
    expect(load).toHaveBeenCalledTimes(1)
    expect(retry.offline).toBe(false)
  })

  it('取消不计入故障，取消恢复请求后仍能重试', async () => {
    const op = new AbortController()
    await expect(retry.run(op.signal, async () => {
      op.abort()
      return failure()
    })).rejects.toThrow('cancelled')
    expect(retry.offline).toBe(false)
    await retry.run(signal, failure)
    await expect(retry.run(signal, async () => { throw new Error('cancelled') })).rejects.toThrow('cancelled')
    expect(retry.offline).toBe(true)
    expect(await retry.run(signal, success)).toEqual([[1, 0]])
  })

  it('并发旧请求的迟到失败不会覆盖后续成功或重置', async () => {
    for (const reset of [true, false]) {
      let fail!: (error: Error) => void
      const pending = retry.run(signal, () => new Promise((_, reject) => { fail = reject }))
      if (reset) retry.reset()
      else await retry.run(signal, success)
      fail(new Error('timeout'))
      expect(await pending).toEqual([])
      expect(retry.offline).toBe(false)
    }
  })
})
