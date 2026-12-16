import { afterEach, describe, expect, it, vi } from 'vitest'
import { cancelWindowResume, flushWindowResume, isWindowAttended, scheduleWindowResume } from './window-attention'

function doc(visibilityState: DocumentVisibilityState, focused: boolean) {
  return { visibilityState, hasFocus: () => focused }
}

describe('窗口注视判定（决议 #220）', () => {
  it('可见且聚焦时视为正在看', () => {
    expect(isWindowAttended(doc('visible', true))).toBe(true)
  })

  it('最小化 / 隐藏到托盘（不可见）时不算正在看', () => {
    expect(isWindowAttended(doc('hidden', false))).toBe(false)
  })

  it('窗口可见但被其他窗口压住失焦时不算正在看', () => {
    expect(isWindowAttended(doc('visible', false))).toBe(false)
  })
})

describe('窗口恢复时合并展示更新', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('同一次恢复只预约一帧，有会话推送时提前执行一次，已卸载的页面不执行', () => {
    const request = vi.fn<(callback: () => void) => void>()
    vi.stubGlobal('window', { requestAnimationFrame: request })
    vi.stubGlobal('document', { hidden: false })
    const contacts = vi.fn(), messages = vi.fn(), closed = vi.fn()
    scheduleWindowResume(contacts)
    scheduleWindowResume(messages)
    scheduleWindowResume(messages)
    scheduleWindowResume(closed)
    cancelWindowResume(closed)
    expect(request).toHaveBeenCalledOnce()
    expect(contacts).not.toHaveBeenCalled()
    flushWindowResume()
    expect(messages).toHaveBeenCalledOnce()
    request.mock.calls[0][0]()
    expect(messages).toHaveBeenCalledOnce()
    expect(contacts).toHaveBeenCalledOnce()
    expect(closed).not.toHaveBeenCalled()
  })

  it('没有会话推送时由首帧恢复，隐藏状态的刷新不改变展示', () => {
    const request = vi.fn<(callback: () => void) => void>()
    const page = { hidden: false }
    vi.stubGlobal('window', { requestAnimationFrame: request })
    vi.stubGlobal('document', page)
    const update = vi.fn()
    scheduleWindowResume(update)
    page.hidden = true
    flushWindowResume()
    expect(update).not.toHaveBeenCalled()
    page.hidden = false
    request.mock.calls[0][0]()
    expect(update).toHaveBeenCalledOnce()
  })
})
