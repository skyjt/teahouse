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
  it('初始关闭，去掉不可见字符，名字按字符计数', () => {
    expect(emptyAssistantSettings()).toMatchObject({ name: '马仔', enabled: false, replyStyle: 'auto', chat: null, embedding: null })
    expect(assistantName('  马\u200b仔\n')).toBe('马仔')
    expect(assistantName('🐴'.repeat(12))).toBe('🐴'.repeat(12))
    expect(assistantName('🐴'.repeat(13))).toBe('')
  })
})
