import type { TransferView } from '../../../shared/ipc'
import { formatBytes } from './format'
import { tr } from './i18n'

export function isActiveTransfer(t: TransferView): boolean {
  return t.status === 'offering' || t.status === 'accepted'
}

export function fileProgress(t: Pick<TransferView, 'bytesDone' | 'totalSize' | 'queued'>, speed: number) {
  const done = formatBytes(t.bytesDone)
  const total = formatBytes(t.totalSize)
  // 断点计入完成度，不计入速率。未传完时不能四舍五入到 100%。
  const percent = t.totalSize > 0
    ? Math.min(100, Math.max(0, Math.floor(t.bytesDone * 100 / t.totalSize)))
    : undefined
  if (t.queued) return { percent, text: tr('{0} / {1} · 排队等待发送方', { 0: done, 1: total }) }
  const amount = percent === undefined ? total : `${percent}% · ${done} / ${total}`
  return { percent, text: speed > 0 ? `${amount} · ${formatBytes(speed)}/s` : amount }
}

export function fileRecovery(t?: TransferView) {
  if (t?.direction !== 'in' || t.retryable !== true) return
  if (t.status === 'canceled') return { label: tr('重新下载'), saveAs: false }
  if (t.status !== 'failed') return
  const saveAs = t.failureReason === 'write-error'
  return { label: saveAs ? tr('换个位置接收') : tr('继续'), saveAs }
}
