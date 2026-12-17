import { lookup } from 'node:dns/promises'
import * as http from 'node:http'
import * as https from 'node:https'
import { isIP, isIPv4 } from 'node:net'
import { TextDecoder } from 'node:util'
import {
  assistantBaseUrl, assistantIPv4Scope, assistantNeedsTrust, assistantTrustTarget, assistantUrl,
  type AssistantEndpoint, type AssistantServiceAddress
} from '../../shared/assistant'

interface ConnectionOptions {
  endpoint: AssistantServiceAddress
  apiKey: string
  /** 沿用启动时网卡绑定。undefined 自动，空字符串表示所选网卡不可用。 */
  adapterAddress: string | undefined
  signal: AbortSignal
  timeoutMs?: number
}

export interface ModelOptions extends ConnectionOptions {
  endpoint: AssistantEndpoint
  maxTokens?: number
}

export interface AssistantTool {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export type ToolTurn = { text: string; calls: Array<{ name: string; arguments: unknown }> }

type Message = { role: 'user' | 'assistant'; content: string }
type RecordValue = Record<string, unknown>
type EventHandler = (event: string, data: string) => void
type Failure = 'auth' | 'address' | 'network' | 'timeout' | 'cancelled' | 'model' |
  'parameters' | 'incomplete' | 'format' | 'rate' | 'unavailable' | 'trust' | 'blocked' |
  'dns' | 'dnsScope' | 'adapter' | 'refused' | 'unreachable' | 'tls' | 'reset' | 'reasoning'

class ModelError extends Error {
  constructor(code: Failure, readonly status?: number) { super(code) }
}

function record(value: unknown): RecordValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ModelError('format')
  return value as RecordValue
}

function parseJson(data: string, failure: 'format' | 'incomplete' = 'format'): RecordValue {
  try {
    return record(JSON.parse(data))
  } catch {
    // JSON 解析错误可能包含原文，不能直接交给调用方。
    throw new ModelError(failure)
  }
}

function serviceError(status: number, error?: unknown): ModelError {
  const fail = (code: Failure) => new ModelError(code, status >= 300 ? status : undefined)
  if (status === 401 || status === 403) return fail('auth')
  if (status === 408 || status === 504) return fail('timeout')
  if (status === 429) return fail('rate')
  if (status >= 500) return fail('unavailable')
  if (error && typeof error === 'object') {
    const { code, type, param } = error as RecordValue
    if (param === 'model' || code === 'model_not_found' || type === 'model_not_found') return fail('model')
    if (code === 'invalid_api_key' || type === 'authentication_error') return fail('auth')
    if (code === 'rate_limit_exceeded' || type === 'rate_limit_error') return fail('rate')
    if (typeof param === 'string' && /^(reasoning_effort|reasoning|thinking|output_config)(\.|$)/.test(param)) return fail('reasoning')
  }
  if (status === 400 || status === 422) return fail('parameters')
  if (status >= 300) return fail('address')
  return fail('incomplete')
}

function networkError(error: unknown): ModelError {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  switch (code) {
    case 'ENOTFOUND': case 'EAI_AGAIN': return new ModelError('dns')
    case 'ECONNREFUSED': return new ModelError('refused')
    case 'EADDRNOTAVAIL': return new ModelError('adapter')
    case 'ENETUNREACH': case 'EHOSTUNREACH': return new ModelError('unreachable')
    case 'ETIMEDOUT': return new ModelError('timeout')
    case 'ECONNRESET': case 'EPIPE': return new ModelError('reset')
  }
  if (code && /^(ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_)/.test(code)) return new ModelError('tls')
  return new ModelError('network')
}

function loopback(ip: string): boolean {
  return ip === '::1' || (isIPv4(ip) && ip.startsWith('127.'))
}

function internal(ip: string): boolean {
  if (loopback(ip)) return true
  if (isIPv4(ip)) return assistantIPv4Scope(ip) === 'internal'
  return isIP(ip) === 6 && /^f[cd][0-9a-f]{2}:/i.test(ip) // IPv6 ULA
}

async function resolveTarget(url: URL, { adapterAddress: adapter, endpoint }: ConnectionOptions) {
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map(item => item.address)
  if (!addresses.length) throw new ModelError('dns')
  if (!addresses.every(internal)) {
    // 域名解析结果永远不能借用直连地址的授权，混合 DNS 答案整体拒绝。
    if (!isIP(host)) throw new ModelError('dnsScope')
    if (!isIPv4(host) || !assistantTrustTarget(endpoint)) throw new ModelError('blocked')
    if (assistantNeedsTrust(endpoint)) throw new ModelError('trust')
  }
  // 现有网卡选择仅支持 IPv4。混合 DNS 答案不得降级到未绑定的 IPv6。
  const ip = addresses.find(isIPv4) ?? addresses[0]
  const localAddress = loopback(ip) ? undefined : adapter
  if (localAddress !== undefined && (!isIPv4(localAddress) || !isIPv4(ip))) throw new ModelError('adapter')
  return { ip, localAddress, servername: isIP(host) ? undefined : host }
}

/** 不能先写请求再检查连接。固定地址建新连接，保留原 Host 和 TLS 证书校验名。 */
function connect(url: URL, target: Awaited<ReturnType<typeof resolveTarget>>, opts: ConnectionOptions, body?: string) {
  const secure = url.protocol === 'https:'
  const { ip, localAddress, servername } = target
  const headers: http.OutgoingHttpHeaders = { host: url.host }
  if (body !== undefined) {
    headers['content-type'] = 'application/json'
    headers['content-length'] = Buffer.byteLength(body)
  }
  if (opts.endpoint.protocol === 'claude') {
    headers['anthropic-version'] = '2023-06-01'
    if (opts.apiKey) headers['x-api-key'] = opts.apiKey
  } else if (opts.apiKey) headers.authorization = 'Bearer ' + opts.apiKey
  const options: https.RequestOptions = {
    method: body === undefined ? 'GET' : 'POST', hostname: ip, port: url.port || undefined, path: url.pathname,
    agent: false, localAddress, headers, servername, rejectUnauthorized: true
  }
  const request = (secure ? https : http).request(options)
  request.once('socket', socket => {
    socket.once(secure ? 'secureConnect' : 'connect', () => {
      if (request.destroyed || opts.signal.aborted) return
      if (socket.remoteAddress !== ip || (localAddress && socket.localAddress !== localAddress)) {
        request.destroy(new ModelError('adapter'))
        return
      }
      request.end(body)
    })
  })
  return request
}

/** 只在空行交付一个事件，跨 TCP 块保留未完成的行和多行 data。 */
function sseReader(handle: EventHandler) {
  let tail = ''
  let event = ''
  let data: string[] = []
  return (chunk: string, end: boolean) => {
    const lines = (tail + chunk).split(end ? /\r\n|\n|\r/ : /\r\n|\n|\r(?!$)/)
    tail = lines.pop()!
    for (const line of lines) {
      if (!line) {
        if (data.length) handle(event, data.join('\n'))
        event = ''
        data = []
      } else if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
    }
    if (end && (tail || data.length || event)) throw new ModelError('incomplete')
  }
}

async function readResponse(response: http.IncomingMessage, handle?: EventHandler): Promise<RecordValue | undefined> {
  const status = response.statusCode ?? 0
  // 错误页不展示。仅对可能是模型名错误的状态检查结构化错误码。
  const success = status === 200
  if (!success && ![400, 404, 422].includes(status)) throw serviceError(status)
  const stream = success && /^text\/event-stream\b/i.test(response.headers['content-type'] ?? '')
  if (stream && !handle) throw new ModelError('format')
  const feed = stream && handle ? sseReader(handle) : undefined
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let body = ''
  try {
    for await (const chunk of response) {
      bytes += chunk.length
      if (bytes > (success ? 8 * 1024 * 1024 : 64 * 1024)) throw new ModelError('format')
      const text = decoder.decode(chunk, { stream: true })
      if (feed) feed(text, false)
      else body += text
    }
    if (!response.complete) throw new ModelError('incomplete')
    if (feed) {
      feed(decoder.decode(), true)
      return
    }
    const json = parseJson(body + decoder.decode())
    if (!success || json.error) throw serviceError(status, json.error)
    return json
  } catch (error) {
    if (error instanceof ModelError && (success || error.message !== 'format')) throw error
    if (!success) throw serviceError(status)
    throw new ModelError(response.complete ? 'format' : 'incomplete')
  }
}

async function requestModelService(opts: ConnectionOptions, address: string, payload?: RecordValue, handle?: EventHandler) {
  const { signal } = opts
  if (signal.aborted) throw new ModelError('cancelled')
  if (!address) throw new ModelError('address')
  if (/[^\x20-\x7e]/.test(opts.apiKey)) throw new ModelError('auth')

  // 总时限包括 DNS 和持续发送心跳的流。取消后即使解析完成也不能发起新连接。
  let stop: (reason: ModelError) => void
  const stopped = new Promise<never>((_, reject) => { stop = reject })
  const cancel = () => stop(new ModelError('cancelled'))
  const timer = setTimeout(() => stop(new ModelError('timeout')), opts.timeoutMs ?? 20_000)
  signal.addEventListener('abort', cancel, { once: true })
  let request: http.ClientRequest | undefined
  try {
    const url = new URL(address)
    const target = await Promise.race([stopped, resolveTarget(url, opts)])
    if (signal.aborted) throw new ModelError('cancelled')
    const req = connect(url, target, opts, JSON.stringify(payload))
    request = req
    const pending = new Promise<http.IncomingMessage>((resolve, reject) => {
      req.once('response', resolve)
      req.once('error', reject)
    })
    const response = await Promise.race([stopped, pending])
    return await Promise.race([stopped, readResponse(response, handle)])
  } catch (error) {
    if (error instanceof ModelError) throw error
    throw networkError(error)
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    request?.destroy()
  }
}

async function post(opts: ModelOptions, payload: RecordValue, handle?: EventHandler) {
  if (!opts.endpoint.model.trim()) throw new ModelError('model')
  return requestModelService(opts, assistantUrl(opts.endpoint), payload, handle)
}

/** 和真实调用共用鉴权、网卡绑定和目标校验。只将有效的模型 ID 返回给设置页。 */
export async function listModels(opts: ConnectionOptions): Promise<string[]> {
  const base = assistantBaseUrl(opts.endpoint)
  if (!base) throw new ModelError('address')
  const result = await requestModelService(opts, base + '/models')
  const models = result?.data ?? result?.models
  if (!Array.isArray(models)) throw new ModelError('format')
  const ids = new Set<string>()
  for (const model of models) {
    const id = typeof model === 'string' ? model : model?.id ?? model?.name
    if (typeof id !== 'string' || !id || id.length > 256 || /[\s\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(id)) continue
    if (id === opts.apiKey || (opts.apiKey.length >= 8 && id.includes(opts.apiKey))) continue
    ids.add(id)
    if (ids.size >= 1000) break
  }
  return [...ids]
}

function generationPayload(opts: ModelOptions, system: string, messages: Message[], stream: boolean) {
  const { protocol, model, effort, adaptive } = opts.endpoint
  const limit = opts.maxTokens ?? 2048
  const input = messages.map(({ role, content }) => ({ role, content }))
  const strength = effort === 'default' ? undefined : effort === 'off' ? 'none' : effort
  switch (protocol) {
    case 'responses':
      return {
        model, stream, store: false, instructions: system, input, max_output_tokens: limit,
        reasoning: strength ? { effort: strength } : undefined
      }
    case 'chat': {
      // DeepSeek V4.1 Flash 接受 reasoning_effort=none 后仍可能推理。
      // 仅在明确识别的 Chat 模型上使用它的原生开关，其他网关保持标准格式。
      const disable = effort === 'off' && model.toLowerCase() === 'deepseek-v4.1-flash'
      return {
        model, stream, messages: [{ role: 'system', content: system }, ...input],
        max_completion_tokens: limit,
        ...(disable ? { thinking: { type: 'disabled' } } : { reasoning_effort: strength })
      }
    }
    case 'claude':
      if (!adaptive && strength && effort !== 'off') throw new ModelError('parameters')
      return {
        model, stream, system, messages: input, max_tokens: limit,
        thinking: effort === 'off' ? { type: 'disabled' } : adaptive ? { type: 'adaptive' } : undefined,
        output_config: adaptive && strength && effort !== 'off' ? { effort } : undefined
      }
    default: throw new ModelError('parameters')
  }
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw new ModelError('format')
  return value
}

function blocks(content: unknown, type: 'text' | 'output_text'): string {
  if (!Array.isArray(content)) throw new ModelError('format')
  return content.map(part => {
    const block = record(part)
    if (block.type === 'refusal') throw new ModelError('incomplete')
    return block.type === type ? text(block.text) : ''
  }).join('')
}

function responsesText(response: RecordValue): string {
  if (response.status !== 'completed' || response.error || response.incomplete_details) throw new ModelError('incomplete')
  if (!Array.isArray(response.output)) throw new ModelError('format')
  return response.output.map(part => {
    const item = record(part)
    if (item.type !== 'message') return ''
    if (item.status && item.status !== 'completed') throw new ModelError('incomplete')
    return blocks(item.content, 'output_text')
  }).join('')
}

function chatText(message: unknown): string {
  const { content, refusal } = record(message)
  if (refusal) throw new ModelError('incomplete')
  if (content == null) return ''
  return Array.isArray(content) ? blocks(content, 'text') : text(content)
}

function checkStop(reason: unknown, claude: boolean): void {
  if (claude ? reason !== 'end_turn' && reason !== 'stop_sequence' : reason !== 'stop') {
    throw new ModelError('incomplete')
  }
}

// 部分兼容网关把思考标签放进正文。跨 delta 只暂存可能的标签名，属性和隐藏正文直接丢弃。
const reasoningTags = ['think', 'thinking', 'reasoning'].flatMap(name => ['<' + name, '</' + name])

function visibleText() {
  let prefix = ''
  let closing = ''
  let attributes = false
  let quote = ''
  return (value: string, end = false) => {
    if (!prefix && !closing && !attributes && !value.includes('<')) return value
    let visible = ''
    for (const char of value) {
      if (attributes) {
        // 引号内的 > 或 </thinking> 不能提前结束隐藏块。
        if (quote) {
          if (char === quote) quote = ''
        } else if (char === '"' || char === "'") quote = char
        else if (char === '>') attributes = false
      } else if (char === '<') {
        if (!closing) visible += prefix
        prefix = '<'
      } else if (prefix) {
        const name = prefix.toLowerCase()
        if (/[\s>]/.test(char) && reasoningTags.includes(name)) {
          if (name.startsWith('</')) {
            if (closing !== name) throw new ModelError('incomplete')
            closing = ''
          } else {
            if (closing) throw new ModelError('incomplete')
            closing = '</' + name.slice(1)
          }
          attributes = char !== '>'
        } else {
          prefix += char
          if (reasoningTags.some(tag => tag.startsWith(prefix.toLowerCase()))) continue
          if (!closing) visible += prefix
        }
        prefix = ''
      } else if (!closing) visible += char
    }
    if (end) {
      if (closing || attributes) throw new ModelError('incomplete')
      visible += prefix
      prefix = ''
    }
    return visible
  }
}

/** 只读取各协议的正文白名单。增量只供临时显示，对外结果必须通过结束标记和 HTTP 完整性检查。 */
class AnswerReader {
  private readonly filter = visibleText()
  private answer = ''
  private stopped = false
  private done = false
  private readonly claudeBlocks = new Map<number, { visible: boolean; pending: string; closed: boolean }>()
  private nextBlock = 0

  constructor(private readonly opts: ModelOptions, private readonly onDelta?: (text: string) => void) {}

  private append(value: string, end = false): void {
    if (value && (this.done || this.stopped)) throw new ModelError('incomplete')
    if (this.opts.signal.aborted) throw new ModelError('cancelled')
    const visible = this.filter(value, end)
    if (!visible) return
    this.answer += visible
    this.onDelta?.(visible)
  }

  private chatChunk(json: RecordValue): void {
    if (json.usage && json.choices == null) return
    if (!Array.isArray(json.choices)) throw new ModelError('format')
    for (const [position, item] of json.choices.entries()) {
      const { index, delta, finish_reason } = record(item)
      if ((index ?? position) !== 0) continue
      if (delta != null) this.append(chatText(delta))
      if (finish_reason != null) {
        checkStop(finish_reason, false)
        this.stopped = true
      }
    }
  }

  private claudeBlock(type: string, json: RecordValue): void {
    const i = json.index
    if (typeof i !== 'number' || !Number.isSafeInteger(i) || i < this.nextBlock || i > 4096) throw new ModelError('format')
    const block = this.claudeBlocks.get(i)
    if (type === 'content_block_start') {
      if (block) throw new ModelError('incomplete')
      const start = record(json.content_block)
      if (start.type === 'refusal') throw new ModelError('incomplete')
      const visible = start.type === 'text'
      this.claudeBlocks.set(i, { visible, pending: visible ? text(start.text) : '', closed: false })
    } else if (!block || block.closed) {
      // 只有开始事件能确认块的类型与首段文字，不能从中途收到的增量拼出答案。
      throw new ModelError('incomplete')
    } else if (type === 'content_block_delta') {
      const delta = record(json.delta)
      if (block.visible && delta.type === 'text_delta') block.pending += text(delta.text)
    } else block.closed = true
    // 可能交错收到不同序号的块。只把前序已完整的部分交给界面。
    while (this.claudeBlocks.has(this.nextBlock)) {
      const first = this.claudeBlocks.get(this.nextBlock)!
      this.append(first.pending)
      first.pending = ''
      if (!first.closed) break
      this.claudeBlocks.delete(this.nextBlock++)
    }
  }

  event = (event: string, data: string): void => {
    const { protocol } = this.opts.endpoint
    if (event !== 'error' && data.trim() === '[DONE]') {
      if (protocol === 'chat') this.done = this.stopped
      if (!this.done) throw new ModelError('incomplete')
      return
    }
    const json = parseJson(data, event === 'error' ? 'incomplete' : 'format')
    if (event === 'error' || json.error || json.type === 'error') throw serviceError(200, json.error ?? json)
    if (protocol === 'chat') return this.chatChunk(json)
    const type = text(json.type ?? event)
    if (event && event !== 'message' && event !== type) throw new ModelError('format')
    if (protocol === 'responses') {
      if (type === 'response.output_text.delta') this.append(text(json.delta))
      if (type === 'response.failed') throw serviceError(200, record(json.response ?? {}).error)
      if (type === 'response.incomplete' || type.startsWith('response.refusal.')) {
        throw new ModelError('incomplete')
      }
      if (type === 'response.completed') {
        const result = record(json.response)
        if (result.status !== 'completed' || result.error || result.incomplete_details) throw new ModelError('incomplete')
        // 完成包里的全文只做核对，绝不再回放一次。
        this.append('', true)
        if (result.output && visibleText()(responsesText(result), true) !== this.answer) throw new ModelError('incomplete')
        this.done = true
      }
    } else if (type === 'content_block_start' || type === 'content_block_delta' || type === 'content_block_stop') {
      this.claudeBlock(type, json)
    } else if (type === 'message_delta') {
      if (json.usage && json.delta == null) return
      const reason = record(json.delta).stop_reason
      if (reason != null) {
        checkStop(reason, true)
        this.stopped = true
      }
    } else if (type === 'message_stop') {
      if (!this.stopped || this.claudeBlocks.size) throw new ModelError('incomplete')
      this.done = true
    }
  }

  finish(json?: RecordValue): string {
    if (this.opts.signal.aborted) throw new ModelError('cancelled')
    if (json) {
      switch (this.opts.endpoint.protocol) {
        case 'responses':
          this.append(responsesText(json), true)
          break
        case 'chat': {
          if (!Array.isArray(json.choices)) throw new ModelError('format')
          const choice = record(json.choices[0])
          checkStop(choice.finish_reason, false)
          this.append(chatText(choice.message), true)
          break
        }
        case 'claude':
          checkStop(json.stop_reason, true)
          this.append(blocks(json.content, 'text'), true)
          break
      }
    } else {
      if (!this.done) throw new ModelError('incomplete')
      this.append('', true)
    }
    if (this.opts.signal.aborted) throw new ModelError('cancelled')
    if (!this.answer.trim()) throw new ModelError('format')
    return this.answer
  }
}

export async function generateText(
  opts: ModelOptions, system: string, messages: Message[], onDelta?: (text: string) => void
): Promise<string> {
  const payload = generationPayload(opts, system, messages, !!onDelta)
  const reader = new AnswerReader(opts, onDelta)
  return reader.finish(await post(opts, payload, reader.event))
}

function functionCall(data: RecordValue) {
  return { name: text(data.name), arguments: parseJson(text(data.arguments)) }
}

/** 只有整轮完整、无拒答时才交付调用。工具轮的附带正文不作为最终回答。 */
function toolCalls(protocol: AssistantEndpoint['protocol'], json: RecordValue): ToolTurn['calls'] {
  if (json.type === 'error' || json.refusal) throw new ModelError('incomplete')
  if (protocol === 'chat') {
    if (!Array.isArray(json.choices)) throw new ModelError('format')
    const choice = record(json.choices[0])
    const message = record(choice.message)
    const pending = message.tool_calls ?? []
    if (!Array.isArray(pending)) throw new ModelError('format')
    if (!pending.length) return []
    if (choice.finish_reason !== 'tool_calls') throw new ModelError('incomplete')
    chatText(message)
    return pending.map(part => {
      const call = record(part)
      if (call.type !== 'function') throw new ModelError('format')
      return functionCall(record(call.function))
    })
  }

  const responses = protocol === 'responses'
  const parts = responses ? json.output : json.content
  if (!Array.isArray(parts)) throw new ModelError('format')
  const pending: RecordValue[] = []
  for (const part of parts) {
    const item = record(part)
    if (item.type === 'refusal' || item.type === 'error' || item.error ||
        (item.status != null && item.status !== 'completed')) throw new ModelError('incomplete')
    if (item.type === (responses ? 'function_call' : 'tool_use')) pending.push(item)
  }
  if (!pending.length) return []
  if (responses) {
    responsesText(json)
    return pending.map(functionCall)
  }
  if (json.stop_reason !== 'tool_use') throw new ModelError('incomplete')
  blocks(json.content, 'text')
  return pending.map(item => ({ name: text(item.name), arguments: record(item.input) }))
}

/** 仅请求一轮。工具参数仍须由上层按本机允许的范围和各自的参数约束校验。 */
export async function generateToolTurn(
  opts: ModelOptions, system: string, messages: Message[], tools: AssistantTool[]
): Promise<ToolTurn> {
  const payload = generationPayload(opts, system, messages, false)
  const { protocol } = opts.endpoint
  const names = new Set(tools.map(tool => tool.name))
  const definitions = tools.map(({ name, description, parameters }) => {
    if (protocol === 'claude') return { name, description, input_schema: parameters }
    if (protocol === 'chat') return { type: 'function', function: { name, description, parameters } }
    // Responses 默认会把可选参数也转为必填。
    return { type: 'function', name, description, parameters, strict: false }
  })
  // 兼容忽略 stream:false 仍以 SSE 返回最终文本的网关，增量不交给界面。
  const reader = new AnswerReader(opts)
  const json = await post(opts, { ...payload, tools: definitions }, reader.event)
  if (opts.signal.aborted) throw new ModelError('cancelled')
  const calls = json ? toolCalls(protocol, json) : []
  if (calls.some(call => !names.has(call.name))) throw new ModelError('format')
  return { text: calls.length ? '' : reader.finish(json), calls }
}

export async function embedTexts(opts: ModelOptions, texts: string[]): Promise<number[][]> {
  if (opts.endpoint.protocol !== 'embedding' || !texts.length) throw new ModelError('parameters')
  const result = await post(opts, { model: opts.endpoint.model, input: texts })
  if (!Array.isArray(result?.data) || result.data.length !== texts.length) throw new ModelError('format')
  const vectors: number[][] = []
  let dimensions: number | undefined
  for (const item of result.data) {
    const { index, embedding } = record(item)
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= texts.length || vectors[index] ||
        !Array.isArray(embedding) || !embedding.length || !embedding.every(Number.isFinite) ||
        (dimensions !== undefined && dimensions !== embedding.length)) throw new ModelError('format')
    dimensions = embedding.length
    vectors[index] = embedding
  }
  return vectors
}
