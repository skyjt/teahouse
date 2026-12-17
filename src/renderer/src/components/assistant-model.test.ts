import { webcrypto } from 'node:crypto'
import { effectScope } from 'vue'
import { expect, it, onTestFinished, vi } from 'vitest'
import { emptyAssistantSettings, type AssistantSettings } from '../../../shared/assistant'
import { thinkingChoices, thinkingValue, useAssistantModel, withThinking } from './assistant-model'

function open(kind: 'chat' | 'embedding' = 'chat', patch?: Partial<AssistantSettings>) {
  if (!globalThis.crypto) {
    vi.stubGlobal('crypto', webcrypto)
    onTestFinished(() => { vi.unstubAllGlobals() })
  }
  const settings: AssistantSettings = {
    ...emptyAssistantSettings(),
    chat: { protocol: 'chat', baseUrl: 'https://gateway.local/v1', model: 'internal', effort: 'medium', adaptive: false },
    hasChatKey: true,
    ...patch
  }
  const api = {
    testAssistant: vi.fn().mockResolvedValue({ ok: true, value: null }),
    cancelAssistant: vi.fn().mockResolvedValue(undefined)
  }
  const scope = effectScope()
  const form = scope.run(() => useAssistantModel(kind, settings, api))!
  onTestFinished(() => scope.stop())
  return { form, api, settings, scope }
}

it('只在原服务保留凭据，改模型会清除旧测试结论和思考参数', async () => {
  const { form, api, settings } = open()
  await form.test()
  expect(api.testAssistant).toHaveBeenCalledWith(expect.any(String), settings.chat, undefined)
  expect(form.verified.value).toBe(true)
  form.draft.model = 'other'
  expect(form.verified.value).toBe(false)
  expect(form.prepare()).toEqual({ endpoint: { ...settings.chat, model: 'other', effort: 'default' }, key: undefined })
  expect(settings.chat?.model).toBe('internal')
  form.draft.protocol = 'responses'
  expect(form.prepare()?.key).toBe('')
  form.secret.value = 'replacement'
  form.draft.baseUrl = 'https://different.local'
  expect(form.secret.value).toBe('')
  expect(form.prepare()?.key).toBe('')
  expect(form.url.value).toBe('https://different.local/v1/responses')
})

it('向量服务只沿用基础地址，不继承对话模型或凭据', async () => {
  const { form, settings, api } = open('embedding')
  form.draft.baseUrl = settings.chat!.baseUrl
  await form.test()
  expect(form.invalidField.value).toBe('model')
  expect(api.testAssistant).not.toHaveBeenCalled()
  form.draft.model = 'text-embedding'
  expect(form.prepare()).toEqual({
    endpoint: { protocol: 'embedding', baseUrl: settings.chat!.baseUrl, model: 'text-embedding', effort: 'default', adaptive: false },
    key: ''
  })
  form.draft.baseUrl += '/chat/completions'
  await form.test()
  expect(form.invalidField.value).toBe('baseUrl')
  expect(api.testAssistant).not.toHaveBeenCalled()
})

it('会话密钥过期后需重填或明确清除，允许使用免认证服务', () => {
  const { form } = open('chat', { hasChatKey: false, missingChatKey: true })
  expect(form.prepare()).toBeUndefined()
  expect(form.error.value).toBeTruthy()
  form.clearKey()
  expect(form.error.value).toBe('')
  expect(form.prepare()?.key).toBe('')
})

it('停止测试、编辑和离开页面均取消请求，过期响应不覆盖新结果', async () => {
  const { form, api, scope } = open()
  let finish!: (result: unknown) => void
  api.testAssistant.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const pending = form.test()
  const id = form.activeTest.value
  await form.test()
  expect(api.cancelAssistant).toHaveBeenCalledWith(id)
  api.testAssistant.mockResolvedValueOnce({ ok: false, error: 'timeout' })
  await form.test()
  finish({ ok: true, value: null })
  await pending
  expect(form.verified.value).toBe(false)
  expect(form.error.value).toBeTruthy()
  const testing = form.test()
  form.secret.value = 'temporary'
  await testing
  expect(form.verified.value).toBe(false)
  const leaving = form.test()
  scope.stop()
  await leaving
  expect(form.secret.value).toBe('')
  expect(api.cancelAssistant).toHaveBeenCalledTimes(3)
})

it('Claude 选择具体强度时使用自适应，切回自适应默认值时清除原强度', () => {
  const { form } = open()
  form.draft.protocol = 'claude'
  const adaptive = withThinking(form.draft, 'adaptive')
  expect(adaptive).toMatchObject({ adaptive: true, effort: 'default' })
  adaptive.effort = 'high'
  expect(thinkingValue(adaptive)).toBe('high')
  expect(withThinking(adaptive, 'adaptive')).toMatchObject({ adaptive: true, effort: 'default' })
  expect(withThinking(adaptive, 'off')).toMatchObject({ adaptive: false, effort: 'off' })
  expect(withThinking(adaptive, 'default')).toMatchObject({ adaptive: false, effort: 'default' })
})

it.each(['chat', 'responses', 'claude'] as const)('%s 可以从同一下拉框选择六档，跟随模型仍独立', protocol => {
  const { form } = open()
  form.draft.protocol = protocol
  const options = thinkingChoices(protocol === 'claude')
  for (const effort of ['off', 'low', 'medium', 'high', 'xhigh', 'max', 'default'] as const) {
    expect(options.find(item => item.value === effort)).toBeDefined()
    const next = withThinking(form.draft, effort)
    expect(thinkingValue(next)).toBe(effort)
    expect(next.adaptive).toBe(protocol === 'claude' && effort !== 'default' && effort !== 'off')
  }
})

it('未确认的地址不能用于测试，撤销授权可以保存，修改地址和协议均清除授权', async () => {
  const { form, api } = open()
  const base = 'http://100.64.10.23:60801/v1'
  form.draft.baseUrl = base
  await form.test()
  expect(api.testAssistant).not.toHaveBeenCalled()
  expect(form.error.value).toBe('请勾选「信任此地址」')
  form.draft.trustedBaseUrl = base
  await form.test()
  expect(form.verified.value).toBe(true)
  delete form.draft.trustedBaseUrl
  expect(form.prepare(true)?.endpoint).not.toHaveProperty('trustedBaseUrl')
  form.draft.trustedBaseUrl = base
  form.draft.protocol = 'responses'
  expect(form.draft.trustedBaseUrl).toBeUndefined()
  form.draft.trustedBaseUrl = base
  form.draft.baseUrl = base + '/other'
  expect(form.draft.trustedBaseUrl).toBeUndefined()
})

it.each([
  ['address', 404, '未找到接口'], ['address', 307, '重定向'], ['auth', 401, '密钥'], ['auth', 403, '权限'],
  ['model', 404, '模型 ID'], ['reasoning', 422, '跟随模型'], ['unavailable', 502, '网关']
] as const)('测试连接对 %s 展示 HTTP %i 和具体建议', async (error, status, advice) => {
  const { form, api } = open()
  api.testAssistant.mockResolvedValueOnce({ ok: false, error, status })
  await form.test()
  expect(form.error.value).toContain('HTTP ' + status)
  expect(form.error.value).toContain(advice)
})
