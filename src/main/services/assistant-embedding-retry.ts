const pauseMs = 30_000
const slowMs = 1_000

/** 普通查找和简报共用。只记录失败后的重试时机，不保留请求内容，也不启动后台探测。 */
export class AssistantEmbeddingRetry {
  private version = 0
  private retryAt?: number
  private retrying = false

  get offline(): boolean { return this.retryAt !== undefined }

  reset(): void {
    this.version++
    this.retryAt = undefined
    this.retrying = false
  }

  async run(signal: AbortSignal, embed: () => Promise<number[][]>): Promise<number[][]> {
    if (signal.aborted) throw new Error('cancelled')
    const start = performance.now()
    // 暂停结束后，只让第一条实际查询尝试恢复，其他查询仍走关键词。
    if (this.retrying || (this.retryAt !== undefined && start < this.retryAt)) return []
    const version = ++this.version
    this.retrying = this.offline
    try {
      const vectors = await embed()
      if (signal.aborted) throw new Error('cancelled')
      if (this.version === version) this.reset()
      return vectors
    } catch (error) {
      const reason = error instanceof Error ? error.message : ''
      if (signal.aborted || reason === 'cancelled') throw new Error('cancelled')
      if (this.version === version) {
        const now = performance.now()
        // 首次快速失败可能只是短暂中断，允许下一次立即恢复。迟到的结果不覆盖更新的状态。
        const pause = this.offline || reason === 'rate' || reason === 'timeout' || now - start >= slowMs
        this.retryAt = pause ? now + pauseMs : now
      }
      return []
    } finally {
      if (this.version === version) this.retrying = false
    }
  }
}
