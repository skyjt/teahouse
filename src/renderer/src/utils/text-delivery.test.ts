import { effectScope, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LEGACY_TEXT_LIMIT, TEXT_TCP_LIMIT, type TextCheckResult } from '../../../shared/protocol'
import { TEXT_FILE_MAX_BYTES } from '../../../shared/ipc'
import { createConversationDrafts } from './conversation-drafts'
import { textSizeHint, useTextDelivery } from './text-delivery'

const long = '茶'.repeat(1400)
const scope = () => {
  const active = ref('group:a')
  const checkText = vi.fn(async (): Promise<TextCheckResult> => 'ok')
  vi.stubGlobal('window', { pantry: { checkText } })
  const owner = effectScope()
  const guard = owner.run(() => useTextDelivery(() => active.value))!
  return { ...guard, active, checkText, owner }
}
afterEach(() => vi.unstubAllGlobals())

describe('长文本发送前确认', () => {
  it('只在长文时提示长度，并区分可转文件和需分段', () => {
    expect(textSizeHint(LEGACY_TEXT_LIMIT)).toBe('')
    expect(textSizeHint(9728)).toBe('9.5 / 56 KiB')
    expect(textSizeHint(TEXT_TCP_LIMIT)).toBe('56.0 / 56 KiB')
    expect(textSizeHint(TEXT_TCP_LIMIT + 1)).toContain('转为文件')
    expect(textSizeHint(TEXT_FILE_MAX_BYTES + 1)).toContain('分段')
  })

  it('短消息不增加 IPC，长文本携带完整会话、格式、引用、提及信息预检', async () => {
    const g = scope()
    expect(await g.choose('a'.repeat(LEGACY_TEXT_LIMIT))).toBe('text')
    expect(g.checkText).not.toHaveBeenCalled()
    expect(await g.choose(long, ['p'], 'quote', 'markdown')).toBe('text')
    expect(g.checkText).toHaveBeenCalledWith('group:a', long, ['p'], 'quote', 'markdown')
    expect(g.notice.value).toBeNull()
    g.owner.stop()
  })

  it.each(['legacy', 'oversize'] as const)('%s 只在确认后转文件，取消和重复发送不会继续', async reason => {
    const g = scope()
    g.checkText.mockResolvedValue(reason)
    const cancel = g.choose(long)
    await Promise.resolve()
    expect(g.notice.value).toBe(reason)
    expect(await g.choose(long)).toBe('cancel')
    g.answer()
    expect(await cancel).toBe('cancel')
    const send = g.choose(long)
    await Promise.resolve()
    g.answer(true)
    expect(await send).toBe('file')
    expect(g.checking.value).toBe(false)
    g.owner.stop()
  })

  it('UTF-8 正文超限先在本地判断，超过文件上限不能确认发送', async () => {
    const g = scope()
    const over = g.choose('a'.repeat(TEXT_TCP_LIMIT + 1))
    expect(g.notice.value).toBe('oversize')
    g.answer(true)
    expect(await over).toBe('file')
    const huge = g.choose('茶'.repeat(Math.ceil(TEXT_FILE_MAX_BYTES / 3)))
    expect(g.notice.value).toBe('too-large')
    g.answer(true)
    expect(await huge).toBe('cancel')
    expect(g.checkText).not.toHaveBeenCalled()
    g.owner.stop()
  })

  it('普通消息按去掉空白后的正文预检，转文件按完整原文判断上限', async () => {
    const g = scope()
    g.checkText.mockResolvedValue('legacy')
    const send = g.choose(long + ' '.repeat(TEXT_FILE_MAX_BYTES))
    await Promise.resolve()
    expect(g.checkText).toHaveBeenCalledWith('group:a', long, undefined, undefined, undefined)
    expect(g.notice.value).toBe('too-large')
    g.answer(true)
    expect(await send).toBe('cancel')
    g.owner.stop()
  })

  it('切换会话、切回或关闭编辑器后，不接收之前的预检结果与确认', async () => {
    const g = scope()
    g.checkText.mockResolvedValue('legacy')
    const first = g.choose(long)
    g.active.value = 'single:b'
    g.active.value = 'group:a'
    expect(await first).toBe('cancel')
    expect(g.notice.value).toBeNull()
    const second = g.choose(long)
    await Promise.resolve()
    expect(g.notice.value).toBe('legacy')
    g.owner.stop()
    g.answer(true)
    expect(await second).toBe('cancel')
  })

  it('预检异常不能当作旧版，避免误发文件', async () => {
    const g = scope()
    g.checkText.mockRejectedValue(new Error())
    expect(await g.choose(long)).toBe('cancel')
    expect(g.notice.value).toBe('failed')
    expect(g.checking.value).toBe(false)
    g.owner.stop()
  })
})

it('格式化草稿分会话保存，移除会话时一起删除', () => {
  const drafts = createConversationDrafts()
  drafts.setFormatted('single:a', '  ')
  expect(drafts.has('single:a')).toBe(false)
  expect(drafts.getFormatted('single:a')).toBe('  ')
  drafts.setFormatted('single:a', '  **A**\n')
  drafts.setFormatted('group:b', 'B')
  expect(drafts.has('single:a')).toBe(true)
  expect(drafts.getFormatted('single:a')).toBe('  **A**\n')
  drafts.remove('single:a')
  expect(drafts.getFormatted('single:a')).toBe('')
  expect(drafts.has('single:a')).toBe(false)
  expect(drafts.getFormatted('group:b')).toBe('B')
  drafts.setFormatted('group:b', '')
  expect(drafts.has('group:b')).toBe(false)
})
