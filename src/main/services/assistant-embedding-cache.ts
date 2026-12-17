import { createHash } from 'node:crypto'
import type { Evidence } from './assistant-context'
import { embedTexts, type ModelOptions } from './assistant-transport'

const lifetime = 10 * 60_000
const maxBytes = 8 * 1024 * 1024
const maxEntries = 512

interface Entry {
  conversation: string
  vector: Float64Array
  expires: number
  timer: NodeJS.Timeout
}

interface Pending {
  conversations: Set<string>
  superseded: boolean
}

function digest(...values: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(values)).digest('base64')
}

function excerpt(text: string): string {
  // u 模式下成对的代理项是一个码点，只移除截断处或原文中的孤立代理项。
  return text.slice(0, 512).replace(/[\uD800-\uDFFF]/gu, '')
}

function validate(vectors: number[][], count: number, dimensions = vectors[0]?.length): void {
  if (!dimensions || vectors.length !== count) throw new Error('format')
  for (const vector of vectors) {
    if (!Array.isArray(vector) || vector.length !== dimensions) throw new Error('format')
    let norm = 0
    for (const value of vector) {
      if (!Number.isFinite(value)) throw new Error('format')
      norm += value * value
    }
    // 余弦分母还要将两个平方和相乘。零向量和溢出不能进入后续查询。
    if (!Number.isFinite(norm * norm) || norm * norm === 0) throw new Error('format')
  }
}

/** 仅复用本次检索仍有资格入选的消息。内存中只保留摘要和向量，不保存正文、问题或凭据。 */
export class AssistantEmbeddingCache {
  private readonly entries = new Map<string, Entry>()
  private readonly pending = new Set<Pending>()
  private bytes = 0

  clear(): void {
    this.pending.clear()
    for (const key of this.entries.keys()) this.remove(key)
  }

  invalidate(convId: string): void {
    const conversation = digest(convId)
    for (const request of this.pending) if (request.conversations.has(conversation)) this.pending.delete(request)
    for (const [key, entry] of this.entries) if (entry.conversation === conversation) this.remove(key)
  }

  private remove(key: string): void {
    const entry = this.entries.get(key)
    if (!entry) return
    clearTimeout(entry.timer)
    this.bytes -= entry.vector.byteLength
    this.entries.delete(key)
  }

  private read(key: string): number[] | undefined {
    const entry = this.entries.get(key)
    if (!entry) return
    if (entry.expires <= Date.now()) {
      this.remove(key)
      return
    }
    this.entries.delete(key)
    this.entries.set(key, entry)
    return Array.from(entry.vector)
  }

  private store(key: string, conversation: string, values: number[]): void {
    this.remove(key)
    if (values.length * Float64Array.BYTES_PER_ELEMENT > maxBytes) return
    const vector = new Float64Array(values)
    const timer = setTimeout(() => this.remove(key), lifetime).unref()
    this.entries.set(key, { conversation, vector, timer, expires: Date.now() + lifetime })
    this.bytes += vector.byteLength
    while (this.entries.size > maxEntries || this.bytes > maxBytes) this.remove(this.entries.keys().next().value!)
  }

  async vectors(opts: ModelOptions, selfId: string, question: string, candidates: Evidence[]): Promise<number[][]> {
    if (opts.signal.aborted) throw new Error('cancelled')
    const { protocol, baseUrl, model } = opts.endpoint
    const scope = digest(selfId, protocol, baseUrl, model, opts.adapterAddress)
    const order = candidates.map(row => {
      const key = digest(scope, row.convId, row.msgId, row.seq, row.ts, row.text)
      return { key, conversation: digest(row.convId), text: excerpt(row.text), vector: this.read(key) ?? [] }
    })
    const unique = new Map(order.map(row => [row.key, row]))
    const rows = [...unique.values()]
    const pending = { conversations: new Set(rows.map(row => row.conversation)), superseded: false }
    const check = () => {
      if (opts.signal.aborted || !this.pending.has(pending)) throw new Error('cancelled')
    }
    // 同会话的旧请求仍可使用自己的结果，但不能再回填。其他会话的并发查询不受影响。
    for (const prior of this.pending) {
      if (rows.some(row => prior.conversations.has(row.conversation))) prior.superseded = true
    }
    this.pending.add(pending)
    try {
      const missing = rows.filter(row => !row.vector.length)
      const start = Date.now()
      const batch = await embedTexts(opts, [excerpt(question), ...missing.map(row => row.text)])
      check()
      validate(batch, missing.length + 1)
      const query = batch[0]
      missing.forEach((row, i) => { row.vector = batch[i + 1] })

      // 网关可在同一地址和模型名下切换维度。仅补发失配的命中项一次，不重发问题。
      const changed = rows.filter(row => row.vector.length !== query.length)
      if (changed.length) {
        const timeoutMs = opts.timeoutMs === undefined ? undefined : opts.timeoutMs - (Date.now() - start)
        if (timeoutMs !== undefined && timeoutMs <= 0) throw new Error('timeout')
        const refreshed = await embedTexts({ ...opts, timeoutMs }, changed.map(row => row.text))
        check()
        validate(refreshed, changed.length, query.length)
        changed.forEach((row, i) => { row.vector = refreshed[i] })
      }
      if (!pending.superseded) {
        for (const row of [...missing, ...changed]) this.store(row.key, row.conversation, row.vector)
      }
      return [query, ...order.map(row => unique.get(row.key)!.vector)]
    } finally {
      this.pending.delete(pending)
    }
  }
}
