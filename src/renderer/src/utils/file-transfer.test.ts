import { describe, expect, it } from 'vitest'
import type { TransferView } from '../../../shared/ipc'
import { fileProgress, fileRecovery, isActiveTransfer } from './file-transfer'

describe('文件卡进度', () => {
  it('实际传输量包含断点，速度使用本轮采样，末段不提前报满', () => {
    expect(fileProgress({ bytesDone: 512, totalSize: 1024 }, 32))
      .toEqual({ percent: 50, text: '50% · 512 B / 1.0 KB · 32 B/s' })
    expect(fileProgress({ bytesDone: 999, totalSize: 1000 }, 0))
      .toEqual({ percent: 99, text: '99% · 999 B / 1000 B' })
    expect(fileProgress({ bytesDone: 1000, totalSize: 1000 }, 0).percent).toBe(100)
  })

  it('排队不展示旧速度，零字节不伪造百分比', () => {
    expect(fileProgress({ bytesDone: 20, totalSize: 100, queued: true }, 90))
      .toEqual({ percent: 20, text: '20 B / 100 B · 排队等待发送方' })
    expect(fileProgress({ bytesDone: 0, totalSize: 0 }, 0)).toEqual({ percent: undefined, text: '0 B' })
  })
})

const incoming: TransferView = {
  transferId: 't', msgId: 'm', convId: 'single:p', peerId: 'p', direction: 'in',
  status: 'failed', retryable: true, bytesDone: 0, totalSize: 5, fileCount: 1,
  name: 'example.txt', expiresAt: 0, savedPath: '', direct: false
}

describe('文件卡恢复操作', () => {
  it('写入失败重新选址，中断继续，取消后重新下载', () => {
    expect(fileRecovery({ ...incoming, failureReason: 'write-error' })).toEqual({ label: '换个位置接收', saveAs: true })
    expect(fileRecovery({ ...incoming, failureReason: 'connection-error' })).toEqual({ label: '继续', saveAs: false })
    expect(fileRecovery({ ...incoming, status: 'canceled' })).toEqual({ label: '重新下载', saveAs: false })
  })

  it('未取得可恢复的入站上下文时不展示重试', () => {
    expect(fileRecovery()).toBeUndefined()
    expect(fileRecovery({ ...incoming, retryable: undefined })).toBeUndefined()
    expect(fileRecovery({ ...incoming, direction: 'out' })).toBeUndefined()
    expect(fileRecovery({ ...incoming, status: 'expired' })).toBeUndefined()
    expect(fileRecovery({ ...incoming, status: 'accepted' })).toBeUndefined()
    expect(fileRecovery({ ...incoming, status: 'declined' })).toBeUndefined()
  })
})

it('群发取消只提交进行中的传输，保留送达名单和其他终态', () => {
  const states = ['done', 'accepted', 'canceled', 'failed', 'offering', 'expired', 'declined'] as const
  const group = states.map((status): TransferView => ({ ...incoming, direction: 'out', status }))
  expect(group.filter(isActiveTransfer).map((t) => t.status)).toEqual(['accepted', 'offering'])
})
