import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { afterSettingsPaint } from './settings-paint'

const frames = new Map<number, FrameRequestCallback>()
function paint(): void {
  for (const [id, callback] of Array.from(frames)) {
    frames.delete(id)
    callback(performance.now())
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
})

afterEach(() => {
  frames.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('正常绘制后马上通知，超时不会重复通知', () => {
  const ready = vi.fn()
  afterSettingsPaint(ready)
  paint()
  expect(ready).not.toHaveBeenCalled()
  paint()
  expect(ready).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(1000)
  expect(ready).toHaveBeenCalledOnce()
})

it.each([0, 1])('隐藏窗口仅收到 %i 次绘制回调也能及时显示', count => {
  const ready = vi.fn()
  afterSettingsPaint(ready)
  if (count) paint()
  vi.advanceTimersByTime(80)
  expect(ready).toHaveBeenCalledOnce()
  expect(frames.size).toBe(0)
})

it('卸载时取消计时器与下一帧', () => {
  const ready = vi.fn()
  const cancel = afterSettingsPaint(ready)
  paint()
  cancel()
  expect(frames.size).toBe(0)
  vi.advanceTimersByTime(1000)
  expect(ready).not.toHaveBeenCalled()
})
