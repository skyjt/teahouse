import {
  assistantNeedsTrust, isSourceRef, type AssistantAnswer, type AssistantEndpoint, type AssistantFollowUp, type AssistantHabit, type AssistantHabitRequest,
  type AssistantMemory, type AssistantPatch, type AssistantRequest, type AssistantResult, type AssistantServiceAddress, type AssistantSettings, type AssistantTodo, type PersonalStyle
} from '../../shared/assistant'
import type { MessageView } from '../../shared/ipc'
import { AssistantConfig, normalizeEndpoint, normalizeServiceAddress, validateKey } from '../store/assistant-config'
import { AssistantFollowUpFile, AssistantHabitFile, AssistantMemoryFile, AssistantTodoFile, type HabitRecord } from '../store/assistant-references'
import { localFollowUp } from './assistant-follow-up-check'
import { confirmedStyle, learnFromSent, personalHabits } from './assistant-habits'
import { fingerprint } from './assistant-references'
import { styleSampleKey } from './assistant-style-rules'
import { personalMemories, recallMemories } from './assistant-memories'
import { AssistantEmbeddingCache } from './assistant-embedding-cache'
import { AssistantEmbeddingRetry } from './assistant-embedding-retry'
import { personalTodos } from './assistant-todos'
import type { AppDatabase } from '../store/db'
import { AssistantContext, AssistantUnread, needsHistory, type Evidence } from './assistant-context'
import { runHistoryAgent } from './assistant-agent'
import { progressQuery, progressAnswer } from './assistant-progress'
import { workAnswer, workQuery } from './assistant-work'
import { briefAnswer } from './assistant-brief'
import type { BriefModels } from './assistant-brief-links'
import { briefQuery } from './assistant-brief-query'
import { needsCitations } from './assistant-citations'
import { mergeMatches, taskAnswer, taskPrompt, validateTask } from './assistant-tasks'
import { embedTexts, generateText, listModels } from './assistant-transport'

interface Dependencies {
  config: AssistantConfig
  database(): AppDatabase | null
  temporaryStorage?(): boolean
  nameOf(id: string): string
  selfId(): string
  selfName(): string
  adapterAddress(): string | undefined
  updated(settings: AssistantSettings): void
  habitsChanged?(): void
  unread(batch: { convId: string; count: number | null }): void
}

const safeErrors = new Set([
  'trust', 'blocked', 'dnsScope', 'dns', 'adapter', 'refused', 'unreachable', 'tls', 'reset', 'reasoning',
  'address', 'auth', 'network', 'model', 'parameters', 'timeout', 'rate', 'incomplete', 'format', 'cancelled',
  'unavailable', 'storage', 'temporary', 'stale', 'empty', 'excluded', 'disabled', 'busy'
])

export function assistantFailure(e: unknown): AssistantResult<never> {
  if (!(e instanceof Error) || !safeErrors.has(e.message)) return { ok: false, error: 'unavailable' }
  const status = 'status' in e ? e.status : undefined
  if (typeof status === 'number' && Number.isInteger(status) && status >= 300 && status < 600) {
    return { ok: false, error: e.message, status }
  }
  return { ok: false, error: e.message }
}

// 只沿用连续短追问前的查找词。本轮的会话范围和排除名单仍然生效，旧回答不能充当聊天来源。
function lookupRequest(req: AssistantRequest): AssistantRequest {
  if (req.task !== 'ask' || !req.history?.length) return req
  const follow = /^(?:(?:那|所以|具体|是|到底)[，, ]*)*(?:在哪[儿里]?|哪[儿里]|地点|时间|几点(?:钟)?|哪天|什么时候|谁(?:发|说)的|谁发给我的|原话|原文|出处|where|when|who (?:said|sent) (?:it|that))(?:呢|啊|是啥|是什么)?[?？。!！]*$/i
  if (!follow.test(req.text!.trim())) return req
  for (let i = req.history.length - 2; i >= 0; i -= 2) {
    const text = req.history[i].content.trim()
    if (follow.test(text)) continue
    const prior = { ...req, text }
    if (needsCitations(prior)) return prior
    break
  }
  return req
}

interface RequestState {
  controller: AbortController
  conversations: Set<string>
  searching: boolean
  briefLookup?: boolean
  replyConvId?: string
}

export class AssistantService {
  private readonly unread: AssistantUnread
  private readonly vectors = new AssistantEmbeddingCache()
  private readonly embeddingRetry = new AssistantEmbeddingRetry()
  private readonly requests = new Map<string, RequestState>()
  private readonly awaitingDelivery = new Map<string, HabitRecord>()
  private settings: AssistantSettings
  private excluded: Set<string>

  constructor(private readonly deps: Dependencies) {
    this.settings = deps.config.view()
    this.excluded = new Set(this.settings.excluded)
    this.unread = new AssistantUnread(deps.unread)
  }

  view(): AssistantSettings { return this.settings }

  private personalContext() {
    if (!this.settings.enabled) throw new Error('disabled')
    // 磁盘库打不开时会临时使用空的内存库。不能据此推断原来的消息已被删除。
    if (this.deps.temporaryStorage?.()) throw new Error('temporary')
    const db = this.deps.database()
    const self = this.deps.selfId()
    if (!db || !self) throw new Error('unavailable')
    return { self, context: new AssistantContext(db, this.deps.nameOf, self) }
  }

  todos(raw: unknown): AssistantTodo[] {
    const { self, context } = this.personalContext()
    const result = personalTodos(raw, new AssistantTodoFile(this.deps.config.root, self), context, this.excluded)
    // 模型核对期间若手动更改了清单，不能把旧快照重新显示为待处理。
    if ((raw as { action: string }).action !== 'list') {
      for (const request of this.requests.values()) {
        if (request.briefLookup) request.controller.abort()
      }
    }
    return result
  }

  followUp(raw: unknown): AssistantFollowUp | null {
    if (!this.settings.hints || !this.settings.followUps) throw new Error('disabled')
    const { self, context } = this.personalContext()
    const root = this.deps.config.root
    return localFollowUp(raw, context, this.excluded, new AssistantTodoFile(root, self), new AssistantFollowUpFile(root, self))
  }

  memories(raw: unknown): AssistantMemory[] {
    const { self, context } = this.personalContext()
    return personalMemories(raw, new AssistantMemoryFile(this.deps.config.root, self), context, this.excluded,
      convId => this.invalidateSearch(convId, true))
  }

  habits(request: AssistantHabitRequest): AssistantHabit[] {
    const { self, context } = this.personalContext()
    const file = new AssistantHabitFile(this.deps.config.root, self)
    const items = personalHabits(request, file, context, this.excluded, this.settings.learnStyle)
    if (request.action !== 'list') {
      const convId = 'convId' in request ? request.convId : undefined
      // 忘记后不接收之前发送、现在才送达的消息，也不继续采用修改前的候选。
      this.dropPending(convId)
      for (const op of this.requests.values()) {
        if (op.replyConvId && (!convId || op.replyConvId === convId)) op.controller.abort()
      }
    }
    return items
  }

  private dropPending(convId?: string): void {
    for (const [id, ref] of this.awaitingDelivery) {
      if (!convId || ref.convId === convId) this.awaitingDelivery.delete(id)
    }
  }

  // 只由主窗口普通发送入口调用。标记只在进程间使用，不改变局域网消息和聊天库格式。
  sentText(msg: MessageView, revision: unknown): void {
    if (!this.settings.enabled || !this.settings.learnStyle || revision !== this.settings.revision ||
        this.excluded.has(msg.convId) || this.deps.temporaryStorage?.() || !msg.isMine ||
        msg.senderId !== this.deps.selfId() || msg.kind !== 'text' || msg.replyTo || msg.format ||
        msg.mentionLinks?.length || !styleSampleKey(msg.text)) return
    const ref = { convId: msg.convId, msgId: msg.id, seq: msg.seq, ts: msg.ts,
      fingerprint: fingerprint({ authorId: msg.senderId, mine: true, text: msg.text }) }
    if (!isSourceRef(ref)) return
    if (msg.status === 'sent') this.recordSample(ref)
    else if (msg.status === 'sending' || msg.status === 'queued') {
      this.awaitingDelivery.set(msg.id, ref)
      if (this.awaitingDelivery.size > 256) this.awaitingDelivery.delete(this.awaitingDelivery.keys().next().value!)
    }
  }

  delivery(event: { id: string; status: string; convId?: string }): void {
    const ref = this.awaitingDelivery.get(event.id)
    if (!ref || event.status === 'queued' || event.status === 'sending') return
    this.awaitingDelivery.delete(event.id)
    if (event.status === 'sent' && ref.convId === event.convId) this.recordSample(ref)
  }

  private recordSample(ref: HabitRecord): void {
    if (!this.settings.learnStyle || this.excluded.has(ref.convId)) return
    try {
      const { self, context } = this.personalContext()
      if (learnFromSent(new AssistantHabitFile(this.deps.config.root, self), context, ref)) this.deps.habitsChanged?.()
    } catch {
      // 不能因学习文件不可用而将已发送的消息误报为失败。管理页读取时会单独显示错误。
    }
  }

  // 引用文件相互独立。清理失败不能中断聊天操作，解除排除前会再次核验。
  forgetReferences(convId?: string, msgId?: string, strict = false): void {
    if ((convId || msgId) && this.deps.temporaryStorage?.()) return
    for (const File of [AssistantTodoFile, AssistantMemoryFile, AssistantHabitFile, AssistantFollowUpFile]) {
      try {
        const file = new File(this.deps.config.root, this.deps.selfId())
        const changed = file.removeWhere(row => this.excluded.has(row.convId) ||
          (msgId ? row.msgId === msgId : row.convId === convId))
        if (changed && File === AssistantHabitFile) this.deps.habitsChanged?.()
      } catch (e) {
        if (strict) throw e
      }
    }
  }

  save(patch: AssistantPatch): AssistantSettings {
    // 上次落盘失败时，先清除仍在排除范围内的引用，避免取消排除时复活。
    const nextExcluded = Array.isArray(patch?.excluded) ? new Set(patch.excluded) : undefined
    if (nextExcluded && [...this.excluded].some(id => !nextExcluded.has(id))) {
      this.forgetReferences(undefined, undefined, true)
    }
    const value = this.deps.config.save(patch)
    this.cancelAll()
    if (!value.enabled || !value.learnStyle) this.awaitingDelivery.clear()
    else for (const id of value.excluded) this.dropPending(id)
    const resetEmbedding = !value.enabled || patch.embedding !== undefined || patch.embeddingKey !== undefined
    if (resetEmbedding || patch.excluded) this.vectors.clear()
    if (resetEmbedding) this.embeddingRetry.reset()
    if (!value.enabled) this.unread.clear()
    for (const id of value.excluded) this.unread.clear(id)
    this.excluded = new Set(value.excluded)
    if (patch.excluded && this.excluded.size) this.forgetReferences()
    this.settings = { ...value, embeddingOffline: value.embeddingOffline || this.embeddingRetry.offline }
    this.deps.updated(this.settings)
    return this.settings
  }

  incoming(msg: MessageView): void {
    if (this.settings.enabled && !this.excluded.has(msg.convId)) this.unread.incoming(msg)
  }

  // Capture the count before ChatService clears it. Only publish after a successful markRead.
  markRead(convId: string, read: () => boolean): void {
    const db = this.deps.database()
    if (!db || !this.settings.enabled || this.excluded.has(convId)) {
      read()
      return
    }
    const count = db.prepare('SELECT unread FROM conversations WHERE id=?').pluck().get(convId)
    if (read() && typeof count === 'number' && count > 0) this.unread.freeze(convId, count)
  }

  invalidate(convId?: string): void {
    if (!convId) this.awaitingDelivery.clear()
    this.unread.clear(convId)
    this.invalidateSearch(convId)
  }

  private invalidateSearch(convId?: string, memoryOnly = false): void {
    if (convId) this.vectors.invalidate(convId)
    else this.vectors.clear()
    for (const op of this.requests.values()) {
      // 忘记仅影响独立提问。聊天内的拟稿和回顾不会读取个人记忆。
      if (memoryOnly && !op.searching) continue
      if (convId ? op.conversations.has(convId) : op.conversations.size) op.controller.abort()
    }
  }

  cancel(owner: number, id: string): void {
    if (typeof id === 'string') this.requests.get(owner + ':' + id)?.controller.abort()
  }

  cancelAll(owner?: number): void {
    for (const [key, op] of this.requests) {
      if (owner === undefined || key.startsWith(owner + ':')) op.controller.abort()
    }
  }

  private async execute<T>(owner: number, id: string, task: (s: AbortSignal, state: RequestState) => Promise<T>): Promise<AssistantResult<T>> {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return { ok: false, error: 'parameters' }
    const key = owner + ':' + id
    if (this.requests.has(key) || this.requests.size >= 4) return { ok: false, error: 'busy' }
    const op = new AbortController()
    const state = { controller: op, conversations: new Set<string>(), searching: false }
    this.requests.set(key, state)
    try {
      const value = await task(op.signal, state)
      return op.signal.aborted ? { ok: false, error: 'cancelled' } : { ok: true, value }
    } catch (error) {
      return op.signal.aborted ? { ok: false, error: 'cancelled' } : assistantFailure(error)
    } finally {
      this.requests.delete(key)
    }
  }

  private options<T extends AssistantServiceAddress>(signal: AbortSignal, endpoint: T, key?: string) {
    return {
      signal, endpoint, adapterAddress: this.deps.adapterAddress(),
      apiKey: key === undefined ? this.deps.config.keyFor(endpoint) : validateKey(key)
    }
  }

  listModels(owner: number, id: string, raw: unknown, key?: string): Promise<AssistantResult<string[]>> {
    return this.execute(owner, id, signal => {
      const endpoint = normalizeServiceAddress(raw)
      return listModels({ ...this.options(signal, endpoint, key), timeoutMs: 8000 })
    })
  }

  test(owner: number, id: string, raw: unknown, key?: string): Promise<AssistantResult<null>> {
    return this.execute(owner, id, async signal => {
      const endpoint = normalizeEndpoint(raw)
      const opts = this.options(signal, endpoint, key)
      if (endpoint.protocol === 'embedding') {
        await embedTexts(opts, ['connection test'])
        // 尚未保存的地址、模型或密钥测试成功，不代表当前查找服务已恢复。
        const saved = this.settings.embedding
        if (!signal.aborted && saved?.baseUrl === endpoint.baseUrl && saved.model === endpoint.model &&
            !this.settings.missingEmbeddingKey && this.deps.config.keyFor(saved) === opts.apiKey) {
          this.embeddingRetry.reset()
          this.syncEmbeddingStatus()
        }
      } else await generateText({ ...opts, maxTokens: 512 }, 'Reply only with OK.', [{ role: 'user', content: 'Ping' }])
      return null
    })
  }

  private syncEmbeddingStatus(): void {
    const offline = this.embeddingRetry.offline || !!this.settings.embedding && assistantNeedsTrust(this.settings.embedding)
    if (offline === this.settings.embeddingOffline) return
    this.settings = { ...this.settings, embeddingOffline: offline }
    this.deps.updated(this.settings)
  }

  private async embed(
    signal: AbortSignal, endpoint: AssistantEndpoint, self: string, question: string, candidates: Evidence[]
  ): Promise<number[][]> {
    const result = await this.embeddingRetry.run(signal, () => {
      const opts = { ...this.options(signal, endpoint), timeoutMs: 4500 }
      return this.vectors.vectors(opts, self, question, candidates)
    })
    if (signal.aborted) throw new Error('cancelled')
    this.syncEmbeddingStatus()
    return result
  }

  private briefModels(signal: AbortSignal, self: string, chat: AssistantEndpoint, embedding: AssistantEndpoint | null): BriefModels {
    return {
      // 将首条原话用作向量批次的首项，其余原话沿用现有的十分钟会话缓存。
      embed: embedding ? ([first, ...rest]) => this.embed(signal, embedding, self, first.text, rest) : undefined,
      judge: (system, content) => generateText(
        { ...this.options(signal, chat), timeoutMs: chat.effort === 'off' ? 20_000 : 30_000 },
        system, [{ role: 'user', content }]
      )
    }
  }

  run(owner: number, raw: unknown, stream: (text: string) => void): Promise<AssistantResult<AssistantAnswer>> {
    const id = (raw as { id: string } | null)?.id
    return this.execute(owner, id ?? '', async (signal, state) => {
      const { conversations } = state
      const req = validateTask(raw)
      const { enabled, chat, name, excluded, replyStyle } = this.settings
      const embedding = this.settings.embedding && !assistantNeedsTrust(this.settings.embedding) ? this.settings.embedding : null
      if (!enabled || !chat) throw new Error('disabled')
      if (req.convId && this.excluded.has(req.convId)) throw new Error('excluded')
      const db = this.deps.database()
      if (!db && req.task !== 'rewrite') throw new Error('unavailable')
      const self = this.deps.selfId()
      const context = db && new AssistantContext(db, this.deps.nameOf, self)
      const remembered = (day?: [number, number]) => {
        if (!self || !context || this.deps.temporaryStorage?.()) return []
        try {
          return recallMemories(new AssistantMemoryFile(this.deps.config.root, self), context, this.excluded, req.convId, day)
        } catch {
          // 清单损坏时仍可进行普通聊天查找，进入记忆页时再告知用户。
          return []
        }
      }
      if (context && req.task === 'ask') {
        const day = briefQuery(req.text!, req.history)
        if (req.briefLookup && !day) throw new Error('parameters')
        if (day) {
          const file = self && !this.deps.temporaryStorage?.() ? new AssistantTodoFile(this.deps.config.root, self) : undefined
          state.briefLookup = req.briefLookup
          const models = req.briefLookup ? this.briefModels(signal, self, chat, embedding) : undefined
          return briefAnswer(day, context, req.convId, this.excluded, file, signal, conversations, models)
        }
        const query = progressQuery(req.text!)
        if (query) return progressAnswer(query, context.recentText(req.convId, excluded))
        const work = workQuery(req.text!, req.history)
        if (work) return workAnswer(work, context, req.convId, excluded, remembered())
      }
      const chatOptions = this.options(signal, chat)
      const timeoutMs = chat.effort === 'off' ? 20_000 : 30_000
      let rows: Evidence[] = []
      let unreadCount: number | undefined
      if (context && req.task === 'ask' && needsHistory(req)) {
        state.searching = true
        return runHistoryAgent({
          req, context, name, selfName: this.deps.selfName(), model: { ...chatOptions, timeoutMs }, excluded: this.excluded,
          search: async (query, range) => {
            const lookup = query ? { ...req, text: query } : lookupRequest(req)
            const { matches, candidates } = context.search(lookup, excluded, remembered, range)
            let found = matches
            let search: AssistantAnswer['search'] = matches.length || candidates.length ? 'keyword' : 'none'
            for (const row of matches) conversations.add(row.convId)
            // 仅有一条且本机已经找到它，不需要再用向量对它排序。
            const singleMatch = candidates.length === 1 && matches.length === 1 && candidates[0].msgId === matches[0].msgId
            if (embedding && candidates.length && !singleMatch) {
              for (const row of candidates) conversations.add(row.convId)
              const vectors = await this.embed(signal, embedding, self, lookup.text!, candidates)
              if (vectors.length) {
                found = context.completeMatches(lookup, matches, mergeMatches(matches, candidates, vectors), range)
                search = 'hybrid'
              }
            }
            return { rows: found.sort((a, b) => a.seq - b.seq), search }
          }
        })
      } else if (context && (req.task === 'reply' || req.task === 'recap')) {
        const result = context.conversation(req, this.unread.ids(req.convId!))
        conversations.add(req.convId!)
        rows = result.rows
        unreadCount = result.unreadCount
        if (!rows.length) throw new Error('empty')
      }
      if (signal.aborted) throw new Error('cancelled')
      let habit: PersonalStyle | undefined
      if (req.task === 'reply' && context && self && this.settings.learnStyle && replyStyle === 'auto' &&
          !this.deps.temporaryStorage?.()) {
        state.replyConvId = req.convId
        try {
          habit = confirmedStyle(new AssistantHabitFile(this.deps.config.root, self), context, req.convId!)
        } catch {
          // 学习文件不可用时仍可按本轮聊天正常拟稿。
        }
      }
      const { system, messages } = taskPrompt(req, rows, name, this.deps.selfName(), replyStyle, habit)
      const onDelta = req.task === 'ask' ? (text: string) => { if (!signal.aborted) stream(text) } : undefined
      const text = await generateText({ ...chatOptions, timeoutMs }, system, messages, onDelta)
      if (signal.aborted) throw new Error('cancelled')
      context?.assertCurrent(rows)
      return taskAnswer(req, text, rows, 'none', unreadCount)
    })
  }
}
