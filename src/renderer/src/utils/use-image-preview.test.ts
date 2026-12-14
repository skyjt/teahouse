import { nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useImagePreview } from './use-image-preview'

describe('聊天图片预览入口', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('无图片或已在打开时不重复请求，失败后能重试', async () => {
    const openImageViewer = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    vi.stubGlobal('window', { pantry: { openImageViewer } })
    const id = ref<string>()
    const preview = useImagePreview(() => id.value)
    await preview.open()
    expect(openImageViewer).not.toHaveBeenCalled()
    id.value = 'thumbnail'
    await nextTick()
    const request = preview.open()
    expect(preview.opening.value).toBe(true)
    await preview.open()
    await request
    expect(openImageViewer).toHaveBeenCalledTimes(1)
    expect(preview.openFailed.value).toBe(true)
    await preview.open()
    expect(openImageViewer).toHaveBeenCalledTimes(2)
    expect(preview.openFailed.value).toBe(false)
  })

  it('切换缩略图后丢弃前一次错误，当前图请求异常仍显示失败', async () => {
    let reject: (error: Error) => void = () => {}
    const pending = new Promise<boolean>((_, fail) => { reject = fail })
    const openImageViewer = vi.fn().mockReturnValueOnce(pending).mockRejectedValueOnce(new Error())
    vi.stubGlobal('window', { pantry: { openImageViewer } })
    const id = ref('first')
    const preview = useImagePreview(() => id.value)
    const first = preview.open()
    id.value = 'second'
    await nextTick()
    expect(preview.opening.value).toBe(false)
    reject(new Error())
    await first
    expect(preview.openFailed.value).toBe(false)
    await preview.open()
    expect(openImageViewer).toHaveBeenLastCalledWith('second')
    expect(preview.openFailed.value).toBe(true)
    expect(preview.opening.value).toBe(false)
  })
})
