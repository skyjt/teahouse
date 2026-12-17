import type { LookupAddress } from 'node:dns'
import * as http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantEndpoint } from '../../shared/assistant'
import { embedTexts, generateText, type ModelOptions } from './assistant-transport'

// 测试只允许真实回环。即使地址校验回归，模拟域名也不会发起 DNS 解析或向局域网发包。
const lookup = vi.hoisted(() => vi.fn<() => Promise<LookupAddress[]>>())
vi.mock('node:dns/promises', () => ({ lookup }))
vi.mock('node:http', async importOriginal => {
  const real = await importOriginal<typeof http>()
  return { ...real, request: vi.fn((options: http.RequestOptions) => {
    if (options.hostname !== '127.0.0.1') throw new Error('non-loopback')
    return real.request(options)
  }) }
})

type Protocol = AssistantEndpoint['protocol']
type Serve = (response: http.ServerResponse) => void
const servers: http.Server[] = []
const messages = [{ role: 'user' as const, content: 'M6：陈思远问周宁，清单发群里了吗？' }]
const system = '只看给出的消息编号'
const protocols = ['responses', 'chat', 'claude'] as const

function options(protocol: Protocol, baseUrl: string): ModelOptions {
  return {
    endpoint: { protocol, model: 'local', baseUrl, effort: 'default', adaptive: false },
    apiKey: 'unit-test', adapterAddress: '', signal: new AbortController().signal
  }
}

async function mock(protocol: Protocol, serve: Serve) {
  const calls: { path?: string; method?: string; headers: http.IncomingHttpHeaders; body: Record<string, unknown> }[] = []
  const server = http.createServer(async (request, response) => {
    let body = ''
    request.setEncoding('utf8')
    for await (const part of request) body += part
    calls.push({ path: request.url, method: request.method, headers: request.headers, body: JSON.parse(body) })
    serve(response)
  })
  servers.push(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return { opts: options(protocol, 'http://127.0.0.1:' + port + '/team/v1/'), calls, port }
}

afterEach(async () => {
  vi.clearAllMocks()
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))))
})

function ordinary(protocol: Protocol, truncated = false) {
  switch (protocol) {
    case 'responses': return {
      status: truncated ? 'incomplete' : 'completed', output: [
        { type: 'reasoning', text: '隐藏' },
        { type: 'message', content: [{ type: 'output_text', text: 'M6 ' }, { type: 'output_text', text: '待确认' }] }
      ]
    }
    case 'chat': return {
      choices: [{ message: { reasoning_content: '隐藏', content: 'M6 待确认' }, finish_reason: truncated ? 'length' : 'stop' }]
    }
    case 'claude': return {
      stop_reason: truncated ? 'max_tokens' : 'end_turn',
      content: [{ type: 'thinking', thinking: '隐藏' }, { type: 'text', text: 'M6 ' }, { type: 'text', text: '待确认' }]
    }
  }
}

function event(data: unknown, type = '') {
  return (type ? 'event: ' + type + '\r\n' : '') + 'data: ' + JSON.stringify(data) + '\r\n\r\n'
}

function stream(protocol: Protocol, truncated = false): string[] {
  switch (protocol) {
    case 'responses': return [
      event({ type: 'response.reasoning_summary_text.delta', delta: '隐藏' }),
      event({ type: 'response.output_text.delta', delta: 'M6 ' }),
      event({ delta: '待确认' }, 'response.output_text.delta'),
      event({ type: 'response.completed', response: ordinary(protocol, truncated) })
    ]
    case 'chat': return [
      event({ choices: [{ index: 0, delta: { role: 'assistant', reasoning_content: '隐藏' } }] }),
      event({ choices: [{ index: 1, delta: { content: '别的候选' } }, { index: 0, delta: { content: 'M6 ' } }] }),
      'data: {"choices":\r\ndata: [{"index":0, "delta":{"content":"待确认"},"finish_reason":"' +
        (truncated ? 'length' : 'stop') + '"}]}\r\n\r\n',
      event({ choices: [], usage: { total_tokens: 17 } }), 'data: [DONE]\r\n\r\n'
    ]
    case 'claude': return [
      event({ index: 0, content_block: { type: 'thinking' } }, 'content_block_start'),
      event({ index: 0, delta: { type: 'thinking_delta', thinking: '隐藏' } }, 'content_block_delta'),
      event({ index: 0 }, 'content_block_stop'),
      event({ index: 1, content_block: { type: 'text', text: '' } }, 'content_block_start'),
      event({ index: 1, delta: { type: 'text_delta', text: 'M6 ' } }, 'content_block_delta'),
      event({ index: 2, content_block: { type: 'text', text: '' } }, 'content_block_start'),
      event({ index: 2, delta: { type: 'text_delta', text: '待确认' } }, 'content_block_delta'),
      event({ index: 2 }, 'content_block_stop'), event({ index: 1 }, 'content_block_stop'),
      event({ delta: { stop_reason: truncated ? 'max_tokens' : 'end_turn' }, usage: { output_tokens: 7 } }, 'message_delta'),
      event({ type: 'message_stop' })
    ]
    default: throw new Error('unexpected protocol')
  }
}

function sendStream(body: string): Serve {
  return response => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
    const data = Buffer.from(': heartbeat\r\n\r\n' + body)
    // 首个汉字的 UTF-8 序列和 CRLF 都跨块。
    const split = Math.max(13, data.indexOf('待') + 1)
    response.write(data.subarray(0, 12))
    setImmediate(() => {
      response.write(data.subarray(12, split))
      setImmediate(() => response.end(data.subarray(split)))
    })
  }
}

it('只有 DeepSeek V4.1 Flash 的 Chat 关闭档使用原生思考开关', async () => {
  const { opts, calls } = await mock('chat', res => res.end(JSON.stringify(ordinary('chat'))))
  opts.endpoint.model = 'deepseek-v4.1-flash'
  for (const effort of ['off', 'default', 'low', 'medium', 'high'] as const) {
    opts.endpoint.effort = effort
    await generateText(opts, system, messages)
    const { body } = calls[calls.length - 1]
    expect(body.thinking).toEqual(effort === 'off' ? { type: 'disabled' } : undefined)
    expect(body.reasoning_effort).toBe(['off', 'default'].includes(effort) ? undefined : effort)
  }
  opts.endpoint.model += '-other'
  opts.endpoint.effort = 'off'
  await generateText(opts, system, messages)
  expect(calls[5].body.reasoning_effort).toBe('none')
  expect(calls[5].body).not.toHaveProperty('thinking')
})

describe.each(protocols)('%s 的普通及流式响应', protocol => {
  it('保留原编号和发言人，按协议映射路径、鉴权、上限与思考程度', async () => {
    const { opts, calls } = await mock(protocol, res => res.end(JSON.stringify(ordinary(protocol))))
    opts.maxTokens = 500
    expect(await generateText(opts, system, messages)).toBe('M6 待确认')
    const { path, method, headers, body } = calls[0]
    expect(method).toBe('POST')
    expect(body).toMatchObject({ model: 'local', stream: false })
    expect(body).not.toHaveProperty('reasoning')
    expect(body).not.toHaveProperty('reasoning_effort')
    expect(body).not.toHaveProperty('thinking')
    expect(body).not.toHaveProperty('output_config')
    if (protocol === 'claude') {
      expect(headers['x-api-key']).toBe(opts.apiKey)
      expect(headers['anthropic-version']).toBe('2023-06-01')
      expect(headers.authorization).toBeUndefined()
      expect(path).toBe('/team/v1/messages')
      expect(body).toMatchObject({ system, messages, max_tokens: 500 })
      opts.endpoint.adaptive = true
    } else {
      expect(headers.authorization).toBe('Bearer ' + opts.apiKey)
      expect(headers['x-api-key']).toBeUndefined()
      if (protocol === 'responses') {
        expect(path).toBe('/team/v1/responses')
        expect(body).toMatchObject({ instructions: system, input: messages, max_output_tokens: 500, store: false })
      } else {
        expect(path).toBe('/team/v1/chat/completions')
        expect(body).toMatchObject({ messages: [{ role: 'system', content: system }, ...messages], max_completion_tokens: 500 })
      }
    }
    opts.endpoint.effort = 'high'
    await generateText(opts, system, messages)
    expect(calls[1].body).toMatchObject({
      responses: { reasoning: { effort: 'high' } }, chat: { reasoning_effort: 'high' },
      claude: { thinking: { type: 'adaptive' }, output_config: { effort: 'high' } }
    }[protocol])
    opts.endpoint.adaptive = false
    opts.endpoint.effort = 'off'
    await generateText(opts, system, messages)
    expect(calls[2].body).toMatchObject({
      responses: { reasoning: { effort: 'none' } }, chat: { reasoning_effort: 'none' }, claude: { thinking: { type: 'disabled' } }
    }[protocol])
    expect(calls[2].body).not.toHaveProperty('output_config')
  })

  it('处理分块、交错块、用量尾包，只追加可见正文一次', async () => {
    const { opts, calls } = await mock(protocol, sendStream(stream(protocol).join('')))
    const parts: string[] = []
    expect(await generateText(opts, system, messages, delta => parts.push(delta))).toBe('M6 待确认')
    expect(parts).toEqual(['M6 ', '待确认'])
    expect(calls[0].body.stream).toBe(true)
  })

  it('兼容收到 stream 参数后仍返回普通 JSON 的内网网关', async () => {
    const { opts, calls } = await mock(protocol, res => {
      res.writeHead(200, { 'content-type': 'application/json; charset=UTF-8' })
      res.end(JSON.stringify(ordinary(protocol)))
    })
    const delta = vi.fn()
    expect(await generateText(opts, system, messages, delta)).toBe('M6 待确认')
    expect(delta.mock.calls).toEqual([['M6 待确认']])
    expect(calls).toHaveLength(1)
    expect(calls[0].body.stream).toBe(true)
  })

  it('拒绝截断、未收到结束标记及流中报错', async () => {
    const incomplete = stream(protocol).slice(0, -1).join('')
    const truncated = stream(protocol, true).join('')
    const replies: Serve[] = [
      res => res.end(JSON.stringify(ordinary(protocol, true))),
      sendStream(truncated), sendStream(incomplete), sendStream(incomplete + event({ type: 'error', error: { message: '原文' } }))
    ]
    const { opts } = await mock(protocol, res => replies.shift()!(res))
    await expect(generateText(opts, system, messages)).rejects.toThrow(/^incomplete$/)
    for (let count = replies.length; count > 0; count--) {
      await expect(generateText(opts, system, messages, vi.fn())).rejects.toThrow(/^incomplete$/)
    }
  })

  it('拒答时不交付已生成的半句', async () => {
    const json = {
      responses: { status: 'completed', output: [{ type: 'message', content: [
        { type: 'output_text', text: '前半句' }, { type: 'refusal', refusal: '拒答' }
      ] }] },
      chat: { choices: [{ message: { content: '前半句', refusal: '拒答' }, finish_reason: 'stop' }] },
      claude: { content: [{ type: 'text', text: '前半句' }], stop_reason: 'refusal' }
    }[protocol]
    const { opts } = await mock(protocol, res => res.end(JSON.stringify(json)))
    await expect(generateText(opts, system, messages)).rejects.toThrow(/^incomplete$/)
  })

  it('总超时即断开，取消后不交付同一块内的后续正文', async () => {
    const controller = new AbortController()
    let hang = true
    const { opts } = await mock(protocol, res => {
      if (hang) res.writeHead(200, { 'content-type': 'text/event-stream' }).write(': ping\n\n')
      else sendStream(stream(protocol).join(''))(res)
    })
    await expect(generateText({ ...opts, timeoutMs: 30 }, system, messages)).rejects.toThrow(/^timeout$/)
    hang = false
    expect(await generateText(opts, system, messages, vi.fn())).toBe('M6 待确认')
    const deltas: string[] = []
    opts.signal = controller.signal
    await expect(generateText(opts, system, messages, value => {
      deltas.push(value)
      controller.abort()
    })).rejects.toThrow(/^cancelled$/)
    expect(deltas).toEqual(['M6 '])
  })
})

it.each([
  ['chat', 'auth', event({ error: { code: 'invalid_api_key', message: '原文' } }, 'error')],
  ['responses', 'rate', event({ type: 'error', code: 'rate_limit_exceeded', message: '原文' }, 'error')],
  ['responses', 'model', event({ response: { error: { code: 'model_not_found', message: '原文' } } }, 'response.failed')],
  ['claude', 'rate', event({ type: 'error', error: { type: 'rate_limit_error', message: '原文' } }, 'error')],
  ['claude', 'incomplete', 'event: error\ndata: 原文\n\n']
] as const)('%s 流中报错时只返回安全错误码 %s', async (protocol, failure, body) => {
  const { opts, calls } = await mock(protocol, sendStream(body))
  const delta = vi.fn()
  await expect(generateText(opts, system, messages, delta)).rejects.toThrow(new RegExp('^' + failure + '$'))
  expect(delta).not.toHaveBeenCalled()
  expect(calls).toHaveLength(1)
})

it.each([
  ['丢失', ''],
  ['重复', event({ index: 0, content_block: { type: 'text', text: '' } }, 'content_block_start').repeat(2)]
])('Claude 内容块开始事件%s时，不能把后半句当成完整正文交付', async (_, start) => {
  const { opts } = await mock('claude', sendStream([
    start,
    event({ index: 0, delta: { type: 'text_delta', text: '后半句' } }, 'content_block_delta'),
    event({ index: 0 }, 'content_block_stop'),
    event({ delta: { stop_reason: 'end_turn' } }, 'message_delta'),
    event({ type: 'message_stop' })
  ].join('')))
  const delta = vi.fn()
  await expect(generateText(opts, system, messages, delta)).rejects.toThrow(/^incomplete$/)
  expect(delta).not.toHaveBeenCalled()
})

describe('兼容网关的正文思考标签', () => {
  it.each([
    '<think>隐藏</think>', '<thinking>隐藏</thinking>', '<reasoning>隐藏</reasoning>',
    '<thinking id="1">隐藏</thinking>', '<THINK\nphase="1">隐藏</think >',
    '<reasoning label=\'含有 </reasoning> 的属性\'>隐藏</reasoning>'
  ])('逐字符分片时过滤 %s，保留正常的小于号和正文', async hidden => {
    const content = 'M6 ' + hidden + '待确认，1 < 2'
    const events = [...content].map(char => event({ choices: [{ delta: { content: char } }] }))
    const { opts } = await mock('chat', sendStream(
      events.join('') + event({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n'
    ))
    const parts: string[] = []
    const result = await generateText(opts, system, messages, delta => parts.push(delta))
    expect(result).toBe('M6 待确认，1 < 2')
    expect(parts.join('')).toBe(result)
  })

  it('标签属性未闭合时，失败前也不能经增量返回标签或隐藏文本', async () => {
    const events = ['M6 ', '<thi', 'nking ', 'id="', '隐藏文字'].map(content => event({ choices: [{ delta: { content } }] }))
    const { opts } = await mock('chat', sendStream(
      events.join('') + event({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n'
    ))
    const delta = vi.fn()
    await expect(generateText(opts, system, messages, delta)).rejects.toThrow(/^incomplete$/)
    expect(delta.mock.calls).toEqual([['M6 ']])
  })

  it('普通响应里的未闭合思考块使整次请求失败', async () => {
    const { opts } = await mock('chat', res => res.end(JSON.stringify({
      choices: [{ message: { content: '前半句<think>隐藏' }, finish_reason: 'stop' }]
    })))
    const delta = vi.fn()
    await expect(generateText(opts, system, messages, delta)).rejects.toThrow(/^incomplete$/)
    expect(delta).not.toHaveBeenCalled()
  })
})

describe('模型连接边界', () => {
  it('域名只解析一次，连接固定到回环 IP 并保留原始 Host', async () => {
    const { opts, calls, port } = await mock('chat', res => res.end(JSON.stringify(ordinary('chat'))))
    opts.endpoint.baseUrl = 'http://example.invalid:' + port
    lookup.mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }])
    await generateText(opts, system, messages)
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(lookup).toHaveBeenCalledWith('example.invalid', { all: true })
    expect(calls[0].headers.host).toBe('example.invalid:' + port)
    expect(http.request).toHaveBeenCalledWith(expect.objectContaining({ hostname: '127.0.0.1', agent: false }))
  })

  it('拒绝混合公网和私网的 DNS 答案、跨协议路径及保留网段', async () => {
    lookup.mockResolvedValueOnce([
      { address: '127.0.0.1', family: 4 }, { address: '203.0.113.20', family: 4 }
    ])
    for (const host of ['example.invalid', '203.0.113.1', '0.0.0.0', '[::]', '[::ffff:808:808]', '169.254.1.1',
      '172.15.255.255', '172.32.0.0', '192.169.0.1', '224.0.0.1', '127.0.0.1/team/v1/messages']) {
      const opts = options('chat', 'http://' + host)
      opts.adapterAddress = undefined
      await expect(generateText(opts, system, messages)).rejects.toThrow(/^address$/)
    }
    expect(http.request).not.toHaveBeenCalled()
  })

  it('网卡失效时所有远端服务停用，绑定 IPv4 时不绕行 IPv6', async () => {
    for (const host of ['10.1.2.3', '192.168.3.4', '172.16.0.1', '172.31.255.254', '[fd00::1]']) {
      await expect(generateText(options('chat', 'http://' + host), system, messages)).rejects.toThrow(/^unavailable$/)
    }
    const opts = options('chat', 'http://[fc00::1]')
    opts.adapterAddress = '192.168.1.3'
    await expect(generateText(opts, system, messages)).rejects.toThrow(/^unavailable$/)
    expect(http.request).not.toHaveBeenCalled()
  })

  it('绑定的网卡传给 TCP，连接错误不切换其他网卡', async () => {
    const opts = options('chat', 'http://10.1.2.3')
    opts.adapterAddress = '10.1.2.5'
    // 上方 mock 在发包前截断，不允许真实 LAN 请求。
    await expect(generateText(opts, system, messages)).rejects.toThrow(/^network$/)
    expect(http.request).toHaveBeenCalledTimes(1)
    expect(http.request).toHaveBeenCalledWith(expect.objectContaining({ localAddress: '10.1.2.5' }))
  })

  it('在 DNS 阶段取消或超时后不会迟发请求', async () => {
    for (const cancel of [true, false]) {
      const controller = new AbortController()
      let finish!: () => void
      lookup.mockReturnValueOnce(new Promise(resolve => {
        finish = () => resolve([{ address: '127.0.0.1', family: 4 }])
      }))
      const opts = { ...options('chat', 'http://example.invalid'), signal: controller.signal, timeoutMs: 20 }
      const request = generateText(opts, system, messages)
      if (cancel) controller.abort()
      await expect(request).rejects.toThrow(cancel ? /^cancelled$/ : /^timeout$/)
      finish()
      await new Promise(resolve => setImmediate(resolve))
    }
    expect(http.request).not.toHaveBeenCalled()
  })

  it('不跟随重定向，不改用其他协议，也不转发原始错误内容', async () => {
    const cases = [
      [307, 'address'], [401, 'auth'], [404, 'address'], [404, 'model'], [422, 'parameters'],
      [429, 'rate'], [503, 'unavailable'], [504, 'timeout'], [200, 'format']
    ] as const
    let index = 0
    const { opts, calls } = await mock('chat', res => {
      const [status, error] = cases[index++]
      res.writeHead(status, { location: '/another' })
      res.end(error === 'model' ? '{"error":{"code":"model_not_found"}}' : '返回错误正文 unit-test')
    })
    for (const [, failure] of cases) {
      await expect(generateText(opts, system, messages)).rejects.toThrow(new RegExp('^' + failure + '$'))
    }
    expect(calls).toHaveLength(cases.length)
    expect(calls.every(call => call.path === '/team/v1/chat/completions')).toBe(true)
  })

  it.each(protocols)('%s 收到结束标记后仍要求完整 HTTP 响应，断流后可以重新请求', async protocol => {
    let interrupted = true
    const { opts, calls } = await mock(protocol, res => {
      const body = stream(protocol).join('')
      res.writeHead(200, { 'content-type': 'text/event-stream', 'content-length': Buffer.byteLength(body) + (interrupted ? 1 : 0) })
      res.end(body)
    })
    await expect(generateText(opts, system, messages, vi.fn())).rejects.toThrow(/^incomplete$/)
    interrupted = false
    expect(await generateText(opts, system, messages, vi.fn())).toBe('M6 待确认')
    expect(calls).toHaveLength(2)
  })
})

describe('Embedding', () => {
  it('按输入顺序还原向量，使用独立路径和凭据', async () => {
    const { opts, calls } = await mock('embedding', res => res.end(JSON.stringify({
      data: [{ index: 1, embedding: [3, 4] }, { index: 0, embedding: [-1, 2] }]
    })))
    opts.apiKey = 'separate-key'
    expect(await embedTexts(opts, ['甲', '乙'])).toEqual([[-1, 2], [3, 4]])
    expect(calls[0]).toMatchObject({
      path: '/team/v1/embeddings', headers: { authorization: 'Bearer separate-key' },
      body: { model: 'local', input: ['甲', '乙'] }
    })
  })

  it('拒绝丢项、重复、维度变化、空向量及非数字', async () => {
    const first = { index: 0, embedding: [1] }
    const inputs = [
      [first], [first, first], [first, { index: 1, embedding: [1, 2] }],
      [first, { index: 1, embedding: [] }], [first, { index: 1, embedding: [null] }]
    ]
    const { opts } = await mock('embedding', res => res.end(JSON.stringify({ data: inputs.shift() })))
    for (let count = inputs.length; count > 0; count--) await expect(embedTexts(opts, ['甲', '乙'])).rejects.toThrow(/^format$/)
  })
})
