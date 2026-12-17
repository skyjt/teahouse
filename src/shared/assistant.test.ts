import { describe, expect, it } from 'vitest'
import { assistantBaseUrl, assistantName, assistantUrl, emptyAssistantSettings, type AssistantEndpoint } from './assistant'

const base = 'https://models.lan/team'
function endpoint(baseUrl: string, protocol: AssistantEndpoint['protocol'] = 'chat'): AssistantEndpoint {
  return { protocol, baseUrl, model: 'demo', effort: 'default', adaptive: false }
}

describe('助手共用的服务地址预览', () => {
  it.each([
    ['chat', 'chat/completions'], ['responses', 'responses'], ['claude', 'messages'], ['embedding', 'embeddings']
  ] as const)('保留网关前缀并且只补一次 %s 的版本号和路径', (protocol, path) => {
    const expected = base + '/v1/' + path
    for (const value of [base, base + '/v1/', expected, expected + '/']) {
      const service = endpoint(value, protocol)
      expect(assistantBaseUrl(service)).toBe(base + '/v1')
      expect(assistantUrl(service)).toBe(expected)
    }
  })
  it('拒绝凭据、查询参数、错误协议或路径，不拼接到新地址', () => {
    for (const address of [
      'https://user:pass@models.lan', 'file:///tmp', 'models.lan', 'http://localhost:0',
      ...['/v1/v1', '/v1/messages', '/v1/completions', '/v1?key=x', '/#hash', '/x%2Fy', '/a//b'].map(path => base + path)
    ]) expect(assistantUrl(endpoint(address))).toBe('')
  })
  it('只把完整的 /v1/models 视作列表接口，保留网关的 /models 前缀', () => {
    expect(assistantUrl(endpoint(base + '/v1/models/'))).toBe(base + '/v1/chat/completions')
    expect(assistantUrl(endpoint(base + '/models'))).toBe(base + '/models/v1/chat/completions')
  })
  it.each([
    ['192.168.1.8', 'http://192.168.1.8/v1'],
    ['10.1.2.3:60801', 'http://10.1.2.3:60801/v1'],
    ['10.1.2.3:60801/team/v1/models', 'http://10.1.2.3:60801/team/v1'],
    ['[::1]:8080/team', 'http://[::1]:8080/team/v1'],
    ['[fd00::10]/v1/', 'http://[fd00::10]/v1'],
    ['https://10.1.2.3:60801/v1', 'https://10.1.2.3:60801/v1'],
    ['http://models.lan:8080', 'http://models.lan:8080/v1']
  ])('IP 简写自动补 HTTP，显式协议保留 %s', (raw, expected) => {
    expect(assistantBaseUrl(endpoint(raw))).toBe(expected)
    expect(assistantUrl(endpoint(raw))).toBe(expected + '/chat/completions')
  })

  it('IP 简写拒绝含混的数字、非法端口、隐式域名和夹带凭据的地址', () => {
    for (const raw of [
      '010.0.0.1', '127.1', '2130706433', '0x7f000001', '192.168.1.300', '192.168.1.1:0',
      '10.1.2.3:65536', '10.1.2.3:', '10.1.2.3.lan:80', 'models.lan:80', '10.1.2.3@evil.lan',
      '10.1.2.3:80/v1?key=x', '//10.1.2.3', '::1:60801', '10.1.2.3:80/v1/messages'
    ]) expect(assistantUrl(endpoint(raw))).toBe('')
  })
  it('初始关闭，去掉不可见字符，名字按字符计数', () => {
    expect(emptyAssistantSettings()).toMatchObject({ name: '马仔', enabled: false, replyStyle: 'auto', chat: null, embedding: null })
    expect(assistantName('  马\u200b仔\n')).toBe('马仔')
    expect(assistantName('🐴'.repeat(12))).toBe('🐴'.repeat(12))
    expect(assistantName('🐴'.repeat(13))).toBe('')
  })
})
