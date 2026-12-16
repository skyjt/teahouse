import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { TEXT_FILE_MAX_BYTES } from '../../../shared/ipc'
import { LEGACY_TEXT_LIMIT, TEXT_TCP_LIMIT, type TextCheckResult } from '../../../shared/protocol'
import { tr } from './i18n'

type Delivery = 'text' | 'file' | 'cancel'
export type TextNotice = Exclude<TextCheckResult, 'ok'> | 'too-large' | 'failed'

export function textSizeHint(bytes: number): string {
  if (bytes <= LEGACY_TEXT_LIMIT) return ''
  if (bytes > TEXT_FILE_MAX_BYTES) return tr('超过 1 MiB，请分段发送')
  if (bytes > TEXT_TCP_LIMIT) return tr('超过消息上限，可转为文件')
  return (bytes / 1024).toFixed(1) + ' / ' + TEXT_TCP_LIMIT / 1024 + ' KiB'
}

/** 协议超限和转成附件是两个决定。只有显式确认后才能创建文件。 */
export function useTextDelivery(activeId: () => string | null) {
  const checking = ref(false)
  const notice = shallowRef<TextNotice | null>(null)
  let resolveChoice: ((value: Delivery) => void) | undefined
  let generation = 0

  function answer(accept = false): void {
    const canOffer = notice.value === 'legacy' || notice.value === 'oversize'
    notice.value = null
    resolveChoice?.(accept && canOffer ? 'file' : 'cancel')
    resolveChoice = undefined
  }

  function cancel(): void {
    generation++
    answer()
    checking.value = false
  }

  watch(activeId, cancel, { flush: 'sync' })
  onScopeDispose(cancel)

  async function choose(original: string, mentions?: string[], replyTo?: string, format?: 'markdown'): Promise<Delivery> {
    const id = activeId()
    const trimmed = original.trim()
    if (!id || checking.value || !trimmed) return 'cancel'
    const text = format ? original : trimmed
    const encoder = new TextEncoder()
    const bytes = encoder.encode(text).length
    if (bytes <= LEGACY_TEXT_LIMIT) return 'text'
    const run = generation
    checking.value = true
    try {
      const result = bytes > TEXT_FILE_MAX_BYTES ? 'too-large' : bytes > TEXT_TCP_LIMIT ? 'oversize'
        : await window.pantry.checkText(id, text, mentions, replyTo, format)
      if (generation !== run) return 'cancel'
      if (result === 'ok') return 'text'
      // 普通消息会去除首尾空白，转文件则保留原文。按实际写入的字节数提示。
      notice.value = (result === 'legacy' || result === 'oversize') && original !== text &&
        encoder.encode(original).length > TEXT_FILE_MAX_BYTES ? 'too-large' : result
      return await new Promise<Delivery>(resolve => { resolveChoice = resolve })
    } catch {
      if (generation === run) notice.value = 'failed'
      return 'cancel'
    } finally {
      if (generation === run) checking.value = false
    }
  }

  return { checking, notice, choose, answer }
}
