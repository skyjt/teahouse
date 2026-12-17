import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssistantContext, Evidence } from './assistant-context'
import { generateText, generateToolTurn } from './assistant-transport'
import { runHistoryAgent } from './assistant-agent'
import { parseInbox, stamp } from './assistant-inbox'

vi.mock('./assistant-transport', () => ({ generateText: vi.fn(), generateToolTurn: vi.fn() }))

const args = { start: '2025-05-01', end: '2025-05-02', contacts: true }
const stats = { name: 'inbox_stats', arguments: args }
const turn = vi.mocked(generateToolTurn)
const json = vi.mocked(generateText)

function harness() {
  const controller = new AbortController()
  const inbox = vi.fn(() => [{ channel: 'native', name: '张先生', count: 3 }])
  const assertCurrent = vi.fn()
  const search = vi.fn(async () => ({ search: 'keyword' as const, rows: [] as Evidence[] }))
  const options: Parameters<typeof runHistoryAgent>[0] = {
    context: { inbox, assertCurrent } as unknown as AssistantContext, search, name: '马仔', selfName: '本人',
    req: { id: 'a', task: 'ask', text: '今天有没有给我发过消息' }, excluded: new Set(['group:hidden']),
    model: { signal: controller.signal, apiKey: '', adapterAddress: undefined,
      endpoint: { protocol: 'chat', baseUrl: 'http://127.0.0.1', model: 'test', effort: 'default', adaptive: false } }
  }
  return { controller, inbox, search, options, assertCurrent }
}

describe('开放问答的只读工具循环', () => {
  beforeEach(() => vi.resetAllMocks())

  it('不按问句预设工具，同一问题可以先搜原话，再用收信统计核对', async () => {
    const { options, search, inbox } = harness()
    turn.mockResolvedValueOnce({ text: '', calls: [{ name: 'search_messages', arguments: { query: '联调排期' } }] })
      .mockResolvedValueOnce({ text: '', calls: [stats] })
      .mockResolvedValueOnce({ text: '没有消息', calls: [] })
    const answer = await runHistoryAgent(options)
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const next = new Date(start)
    next.setDate(start.getDate() + 1)
    expect(search).toHaveBeenCalledWith('联调排期', [start.getTime(), next.getTime()])
    expect(inbox).toHaveBeenCalledWith(expect.objectContaining({ source: 'all' }), undefined, options.excluded)
    const { toolResults } = JSON.parse(turn.mock.calls[2][2].at(-1)!.content)
    expect(toolResults.map((item: { name: string }) => item.name)).toEqual(['search_messages', 'inbox_stats'])
    expect(toolResults[1].result).toMatchObject({ total: 3, channels: { tea: 0, nwt: 3 } })
    expect(answer.text).toContain('张先生（内网通）3 条')
    expect(JSON.stringify(turn.mock.calls)).not.toMatch(/张先生|group:hidden/)
  })

  it.each([400, 422, 200])('HTTP %i 不提供原生工具时，结构化调用走同样的校验', async status => {
    const { options, inbox } = harness()
    if (status === 200) turn.mockResolvedValueOnce({ text: '没人发过', calls: [] })
    else turn.mockRejectedValueOnce(Object.assign(new Error('parameters'), { status }))
    json.mockResolvedValueOnce(JSON.stringify({ tool: 'inbox_stats', arguments: args })).mockResolvedValueOnce('已完成')
    const answer = await runHistoryAgent(options)
    expect(turn).toHaveBeenCalledTimes(1)
    expect(json).toHaveBeenCalledTimes(2)
    expect(inbox).toHaveBeenCalledOnce()
    expect(answer.text).toContain('内网通 3 条')
    expect(JSON.stringify(json.mock.calls)).not.toContain('张先生')
  })

  it('忽略工具且无证据时不能否认消息，不重复请求鉴权错误', async () => {
    const { options } = harness()
    turn.mockResolvedValueOnce({ text: '没有消息', calls: [] })
    json.mockResolvedValueOnce('没有消息')
    expect((await runHistoryAgent(options)).text).toContain('无法确认')
    turn.mockRejectedValueOnce(Object.assign(new Error('auth'), { status: 401 }))
    await expect(runHistoryAgent(options)).rejects.toThrow('auth')
    expect(json).toHaveBeenCalledTimes(1)
  })

  it.each(['今天收到几条消息？', '上周五下午，内网通发来的附件有几条？', 'How many messages did I receive today?'])(
    '网关静默忽略工具时，收信事实必须经过核对 %s', async text => {
      const { options } = harness()
      options.req.text = text
      turn.mockResolvedValueOnce({ text: '没有收到任何消息。', calls: [] })
      json.mockResolvedValueOnce('没有收到任何消息。')
      const reply = await runHistoryAgent(options)
      expect(json).toHaveBeenCalledOnce()
      expect(reply.text).toContain('无法确认')
      expect(reply.text).not.toContain('没有收到')
    }
  )

  it('客户端不接受模型传入的排除名单或越权会话，也不允许任意工具', async () => {
    const { options, inbox } = harness()
    for (const call of [
      { name: 'send', arguments: {} }, { ...stats, arguments: { ...args, excluded: [] } },
      { name: 'search_messages', arguments: { convId: 'single:x' } }
    ]) {
      turn.mockResolvedValueOnce({ text: '', calls: [call] })
      await expect(runHistoryAgent(options)).rejects.toThrow('parameters')
    }
    expect(inbox).not.toHaveBeenCalled()
  })

  it('搜索工具可独立选择历史区间，跨轮读取前核对旧证据', async () => {
    const { options, search, assertCurrent } = harness()
    const { start, end } = args
    const call = { name: 'search_messages', arguments: { start, end, query: '排期' } }
    turn.mockResolvedValueOnce({ text: '', calls: [call] })
    search.mockResolvedValueOnce({ search: 'keyword', rows: [{ msgId: 'old' } as Evidence] })
    assertCurrent.mockImplementation((rows: Evidence[]) => { if (rows.length) throw new Error('stale') })
    await expect(runHistoryAgent(options)).rejects.toThrow('stale')
    expect(search).toHaveBeenCalledWith('排期', [new Date(start + 'T00:00').getTime(), new Date(end + 'T00:00').getTime()])
    expect(turn).toHaveBeenCalledOnce()
  })

  it('限制调用次数和轮数，取消后不进入下一步', async () => {
    const { options, inbox, controller } = harness()
    turn.mockResolvedValueOnce({ text: '', calls: Array(7).fill(stats) })
    expect((await runHistoryAgent(options)).text).toContain('上限')
    expect(inbox).not.toHaveBeenCalled()
    turn.mockResolvedValue({ text: '', calls: [stats] })
    expect((await runHistoryAgent(options)).text).toContain('上限')
    expect(turn).toHaveBeenCalledTimes(5)
    controller.abort()
    await expect(runHistoryAgent(options)).rejects.toThrow('cancelled')
    expect(turn).toHaveBeenCalledTimes(5)
  })

  it('会话历史按本地时钟限定，拒绝无效日期、超长区间和用户未指定的探测词', () => {
    const { start, end } = parseInbox({ ...args, start: '2025-05-01T08:36', keyword: '报价' }, '查报价')
    expect(stamp(start)).toBe('2025-05-01T08:36')
    expect(stamp(end)).toBe('2025-05-02T00:00')
    for (const patch of [
      { start: '2025-02-30' }, { end: '2025-05-01' }, { end: '2025-06-02' }, { start: '2025-05-01T00:00Z' },
      { source: 'other' }, { sender: '李某' }, { keyword: '机密' }, { contacts: 'false' }, { kind: 'unknown' }
    ]) expect(() => parseInbox({ ...args, ...patch }, '这段时间有没有消息')).toThrow('parameters')
  })
})
