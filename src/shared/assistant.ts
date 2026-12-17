export const assistantTextLimit = 1400

// Keys are write-only across IPC. Missing apiKey keeps the saved key for the same address.
export interface AssistantServiceAddress {
  protocol: 'responses' | 'chat' | 'claude' | 'embedding'
  baseUrl: string
  /** 只对用户确认的单个 IPv4 服务生效，地址、端口或网关前缀变化都会作废。 */
  trustedBaseUrl?: string
}
export const assistantEfforts = ['default', 'off', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export interface AssistantEndpoint extends AssistantServiceAddress {
  model: string
  effort: typeof assistantEfforts[number]
  adaptive: boolean
}
export const replyStyles = ['auto', 'concise', 'polite', 'casual'] as const
export type ReplyStyle = typeof replyStyles[number]
export const personalStyles = ['concise', 'polite', 'casual', 'plain'] as const
export type PersonalStyle = typeof personalStyles[number]
export interface AssistantHabit {
  convId: string
  token: string
  sources: AssistantSource[]
  suggested?: PersonalStyle
  applied?: PersonalStyle
}
export type AssistantHabitRequest =
  | { action: 'list' | 'clear' }
  | { action: 'apply'; convId: string; token: string; style: PersonalStyle }
  | { action: 'forget' | 'defer'; convId: string; token: string }

export interface AssistantSettings {
  revision: number
  enabled: boolean
  name: string
  hints: boolean
  followUps: boolean
  replyStyle: ReplyStyle
  learnStyle: boolean
  excluded: string[]
  chat: AssistantEndpoint | null
  embedding: AssistantEndpoint | null
  hasChatKey: boolean
  hasEmbeddingKey: boolean
  missingChatKey?: boolean
  missingEmbeddingKey?: boolean
  embeddingOffline: boolean
}
export interface AssistantPatch {
  revision: number
  enabled?: boolean
  name?: string
  hints?: boolean
  followUps?: boolean
  replyStyle?: ReplyStyle
  learnStyle?: boolean
  excluded?: string[]
  chat?: AssistantEndpoint | null
  embedding?: AssistantEndpoint | null
  chatKey?: string
  embeddingKey?: string
}
export interface AssistantRequest {
  /** 用户在工作简报上明确发起的后续查找。 */
  briefLookup?: boolean
  /** 本窗口上一轮查询的临时标记，仅供主进程恢复筛选条件。 */
  queryToken?: string
  id: string
  task: 'ask' | 'reply' | 'rewrite' | 'recap'
  convId?: string
  messageId?: string
  text?: string
  history?: { role: 'user' | 'assistant'; content: string }[]
}
export interface AssistantSource {
  convId: string
  msgId: string
  seq: number
  sender: string
  ts: number
  text: string
  file?: true
  truncated?: boolean
}
export type AssistantProgress = 'waiting' | 'promised' | 'taken' | 'cancelled' | 'acknowledged' | 'done'
export type AssistantSourceRef = Pick<AssistantSource, 'convId' | 'msgId' | 'seq' | 'ts'>
export type AssistantTodoRef = AssistantSourceRef
export interface AssistantFollowUp {
  kind: 'reply' | 'promise' | 'approved' | 'returned'
  source: AssistantSource
  origin?: AssistantSource
}
export type AssistantFollowUpRequest =
  | { action: 'check'; convId: string }
  | { action: 'dismiss'; source: AssistantSourceRef }

export function isSourceRef(value: unknown): value is AssistantSourceRef {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { convId, msgId, seq, ts } = value as AssistantSourceRef
  return typeof convId === 'string' && convId.length <= 128 && /^(single|group):.+$/.test(convId) &&
    typeof msgId === 'string' && msgId.length > 0 && msgId.length <= 128 && !/[\s\x00-\x1f\x7f-\x9f]/.test(convId + msgId) &&
    Number.isSafeInteger(seq) && seq >= 0 && Number.isSafeInteger(ts)
}

export interface AssistantMemory {
  source: AssistantSource
  createdAt: number
}
export type AssistantMemoryRequest =
  | { action: 'list' }
  | { action: 'remember' | 'forget'; source: AssistantSourceRef }
export type AssistantTodoStatus = 'pending' | 'done' | 'cancelled'
export type AssistantTodoRequest =
  | { action: 'list' }
  | { action: 'add' | AssistantTodoStatus; source: AssistantTodoRef }

export type AssistantWorkKind =
  | 'topic' | 'waiting' | 'acknowledged' | 'promised' | 'scheduled' | 'rescheduled'
  | 'taken' | 'submitted' | 'done' | 'returned' | 'cancelled' | 'pending' | 'conflict'
export interface AssistantWorkEvent {
  source: AssistantSource
  kind: AssistantWorkKind
}
export interface AssistantWorkThread {
  title?: string
  events: AssistantWorkEvent[]
  incomplete?: boolean
}
export interface AssistantTodo {
  work?: AssistantWorkThread
  source: AssistantSource
  status: AssistantTodoStatus
  updatedAt: number
  progress?: AssistantProgress
  latest?: AssistantSource
}

export interface AssistantPoint {
  text: string
  source: AssistantSource
  progress?: AssistantProgress
  origin?: AssistantSource
}
export type AssistantBriefKind = 'reply' | 'promise' | 'todo' | 'waiting' | 'review' | 'updated'
export interface AssistantBriefItem {
  kind: AssistantBriefKind
  source: AssistantSource
  latest?: AssistantWorkEvent
  possible?: AssistantSource
}
export interface AssistantAnswer {
  queryToken?: string
  /** 本机收信统计，不进入后续模型对话。 */
  inbox?: true
  /** 模型未能提供可核对的引用时，由本机选出的原话编号。 */
  sourceFallback?: number[]
  briefDay?: 'today' | 'yesterday'
  briefLookup?: 'checked' | 'empty' | 'fallback'
  brief?: AssistantBriefItem[]
  work?: AssistantWorkThread[]
  text: string
  suggestions: string[]
  points: AssistantPoint[]
  sources: AssistantSource[]
  search: 'none' | 'keyword' | 'hybrid' | 'local'
  unreadCount?: number
}
export type AssistantResult<T> = { ok: true; value: T } | { ok: false; error: string; status?: number }
export interface AssistantApi {
  getAssistantSettings(): Promise<AssistantSettings>
  listAssistantCompatChats(): Promise<{ id: string; name: string }[]>
  saveAssistantSettings(patch: AssistantPatch): Promise<AssistantResult<AssistantSettings>>
  testAssistant(id: string, endpoint: AssistantEndpoint, apiKey?: string): Promise<AssistantResult<null>>
  listAssistantModels(id: string, endpoint: AssistantServiceAddress, apiKey?: string): Promise<AssistantResult<string[]>>
  runAssistant(request: AssistantRequest & { revision: number }): Promise<AssistantResult<AssistantAnswer>>
  assistantTodos(request: AssistantTodoRequest): Promise<AssistantResult<AssistantTodo[]>>
  assistantFollowUp(request: AssistantFollowUpRequest): Promise<AssistantResult<AssistantFollowUp | null>>
  assistantMemories(request: AssistantMemoryRequest): Promise<AssistantResult<AssistantMemory[]>>
  assistantHabits(request: AssistantHabitRequest): Promise<AssistantResult<AssistantHabit[]>>
  onAssistantHabitsChanged(listener: () => void): () => void
  cancelAssistant(id: string): Promise<void>
  onAssistantSettings(listener: (settings: AssistantSettings) => void): () => void
  onAssistantUnread(listener: (batch: { convId: string; count: number | null }) => void): () => void
  onAssistantDelta(listener: (delta: { id: string; text: string }) => void): () => void
}

export function emptyAssistantSettings(): AssistantSettings {
  return {
    revision: 0, enabled: false, name: '马仔', hints: true, followUps: false, replyStyle: 'auto', learnStyle: false, excluded: [],
    chat: null, embedding: null, hasChatKey: false, hasEmbeddingKey: false,
    embeddingOffline: false
  }
}

export function assistantName(name: string): string {
  if (typeof name !== 'string') return ''
  const cleaned = name.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim()
  return Array.from(cleaned).length <= 12 ? cleaned : ''
}

const paths = {
  chat: '/chat/completions', responses: '/responses', claude: '/messages', embedding: '/embeddings'
} as const

/** IP 直连可省略 http://。域名保留显式协议，已有 HTTPS 服务不会自动降级。 */
export function assistantBaseUrl(endpoint: AssistantServiceAddress): string {
  if (!endpoint || typeof endpoint.baseUrl !== 'string' || !Object.prototype.hasOwnProperty.call(paths, endpoint.protocol)) return ''
  const raw = endpoint.baseUrl.trim()
  if (raw.length > 1024 || /[\s\\?#@]/.test(raw)) return ''
  const directIp = /^((?:\d{1,3}\.){3}\d{1,3}|\[[a-f\d:]+\])(?::\d{1,5})?(?:\/|$)/i.exec(raw)?.[1]
  if (!directIp && !/^https?:\/\//i.test(raw)) return ''
  try {
    const url = new URL(directIp ? 'http://' + raw : raw)
    // 避免 URL 将带前导零的 IPv4 按八进制转换，连接到意料之外的主机。
    if (directIp && !directIp.startsWith('[') && url.hostname !== directIp) return ''
    if (!url.hostname || url.username || url.password || url.port === '0') return ''
    let path = url.pathname.replace(/\/+$/, '')
    const suffix = path.endsWith('/v1/models') ? '/models' :
      path.match(/\/(?:chat\/completions|responses|messages|embeddings|completions)$/)?.[0]
    if (suffix) {
      if (suffix !== '/models' && suffix !== paths[endpoint.protocol]) return ''
      path = path.slice(0, -suffix.length)
    }
    if (/\/v1\/v1$/.test(path) || /\/\//.test(path) || /%(?:2f|5c|00)/i.test(path)) return ''
    const base = url.origin + path + (path.endsWith('/v1') ? '' : '/v1')
    return base.length <= 1024 ? base : ''
  } catch {
    return ''
  }
}

export function assistantUrl(endpoint: AssistantServiceAddress): string {
  const base = assistantBaseUrl(endpoint)
  return base && base + paths[endpoint.protocol]
}

/** 输入必须是 URL 或系统 DNS 已规范化的 IPv4。链路本地、组播和保留地址不接受授权。 */
export function assistantIPv4Scope(ip: string): 'internal' | 'confirm' | 'blocked' {
  const [a, b, c] = ip.split('.').map(Number)
  if (a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'internal'
  if (a === 0 || a >= 224 || (a === 169 && b === 254) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 192 && b === 88 && c === 99) ||
      (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return 'blocked'
  return 'confirm'
}

export function assistantTrustTarget(endpoint: AssistantServiceAddress): string {
  const base = assistantBaseUrl(endpoint)
  if (!base) return ''
  const host = new URL(base).hostname
  return /^\d+\.\d+\.\d+\.\d+$/.test(host) && assistantIPv4Scope(host) === 'confirm' ? base : ''
}

export function assistantNeedsTrust(endpoint: AssistantServiceAddress): boolean {
  const target = assistantTrustTarget(endpoint)
  return !!target && endpoint.trustedBaseUrl !== target
}
