import { webcrypto } from 'node:crypto'
import { computed, effectScope, nextTick } from 'vue'
import { expect, it, onTestFinished, vi } from 'vitest'
import { emptyAssistantSettings, type AssistantSettings } from '../../../shared/assistant'
import { useAssistantModel } from './assistant-model'
import { useAssistantModelList } from './assistant-model-list'

function open(kind: 'chat' | 'embedding' = 'chat', patch?: Partial<AssistantSettings>) {
  vi.useFakeTimers()
  if (!globalThis.crypto) vi.stubGlobal('crypto', webcrypto)
  const settings: AssistantSettings = {
    ...emptyAssistantSettings(),
    chat: { protocol: 'chat', baseUrl: 'https://gateway.local/v1', model: 'manual', effort: 'medium', adaptive: false },
    hasChatKey: true,
    ...patch
  }
  const api = {
    listAssistantModels: vi.fn().mockResolvedValue({ ok: true, value: ['model-a', 'model-b'] }),
    testAssistant: vi.fn().mockResolvedValue({ ok: true, value: null }),
    cancelAssistant: vi.fn().mockResolvedValue(undefined)
  }
  const scope = effectScope()
  const form = scope.run(() => useAssistantModel(kind, settings, api))!
  const list = scope.run(() => useAssistantModelList(
    form.draft, form.secret, form.keepKey, form.missingKey, computed(() => !!form.activeTest.value), api
  ))!
  onTestFinished(() => {
    scope.stop()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  return { form, list, api, scope }
}

it('打开已保存的服务自动取列表，沿用密钥，不替换手填模型、不重置思考程度', async () => {
  const { form, list, api } = open()
  await vi.runAllTimersAsync()
  expect(api.listAssistantModels).toHaveBeenCalledWith(expect.any(String),
    { protocol: 'chat', baseUrl: 'https://gateway.local/v1' }, undefined)
  expect(list.models.value).toEqual(['model-a', 'model-b'])
  await list.load()
  expect(api.listAssistantModels).toHaveBeenCalledTimes(1)
  expect(form.draft).toMatchObject({ model: 'manual', effort: 'medium' })
  await list.load(true)
  expect(api.listAssistantModels).toHaveBeenCalledTimes(2)
})

it('仅在向量服务编辑完成时获取，连续打字、重复失焦和进入模型框共用一次请求', async () => {
  const { form, list, api } = open('embedding')
  form.draft.baseUrl = 'https://gateway.local/v1/embeddings'
  list.schedule({ relatedTarget: Object.assign(new EventTarget(), { id: 'assistant-key' }) })
  await vi.runAllTimersAsync()
  form.secret.value = 'part'
  list.schedule()
  form.secret.value = 'part-two'
  await vi.runAllTimersAsync()
  expect(api.listAssistantModels).not.toHaveBeenCalled()
  list.schedule()
  list.schedule()
  await list.load()
  await vi.runAllTimersAsync()
  expect(api.listAssistantModels).toHaveBeenCalledTimes(1)
  expect(api.listAssistantModels).toHaveBeenCalledWith(expect.any(String),
    { protocol: 'embedding', baseUrl: 'https://gateway.local/v1' }, 'part-two')
  expect(form.draft.model).toBe('')
})

it.each(['chat', 'embedding'] as const)('%s 的 IP 简写统一预览、列表、试连和保存地址，改用 HTTPS 不复用信任或密钥', async kind => {
  const { form, list, api } = open(kind)
  const baseUrl = 'http://100.64.10.23:60801/v1'
  form.draft.baseUrl = '100.64.10.23:60801'
  form.draft.model = 'local'
  form.secret.value = 'fixture-key'
  expect(form.url.value).toBe(baseUrl + (kind === 'chat' ? '/chat/completions' : '/embeddings'))
  await list.load()
  await form.test()
  expect(api.listAssistantModels).not.toHaveBeenCalled()
  expect(api.testAssistant).not.toHaveBeenCalled()
  form.draft.trustedBaseUrl = baseUrl
  await list.load()
  const address = { protocol: kind, baseUrl, trustedBaseUrl: baseUrl }
  expect(api.listAssistantModels).toHaveBeenCalledWith(expect.any(String), address, 'fixture-key')
  await form.test()
  expect(api.testAssistant).toHaveBeenCalledWith(expect.any(String), expect.objectContaining(address), 'fixture-key')
  expect(form.prepare()?.endpoint).toMatchObject(address)
  expect(form.draft.baseUrl).toBe('100.64.10.23:60801')
  form.draft.baseUrl = 'https://100.64.10.23:60801'
  expect(form.draft.trustedBaseUrl).toBeUndefined()
  expect(form.secret.value).toBe('')
  expect(form.prepare()).toBeUndefined()
})

it('非标准网段只在确认后发请求，改变地址立即作废，凭据不可恢复时不尝试免密', async () => {
  const { form, list, api } = open('chat', { hasChatKey: false, missingChatKey: true })
  await vi.runAllTimersAsync()
  await list.load(true)
  expect(api.listAssistantModels).not.toHaveBeenCalled()
  const baseUrl = 'http://100.80.10.1:60801/v1'
  form.draft.baseUrl = baseUrl
  await list.load(true)
  expect(api.listAssistantModels).not.toHaveBeenCalled()
  form.draft.trustedBaseUrl = baseUrl
  await nextTick()
  await vi.runAllTimersAsync()
  expect(api.listAssistantModels).toHaveBeenCalledWith(expect.any(String),
    { protocol: 'chat', baseUrl, trustedBaseUrl: baseUrl }, '')
  form.draft.baseUrl += '/gateway'
  await list.load(true)
  expect(api.listAssistantModels).toHaveBeenCalledTimes(1)
  expect(list.models.value).toEqual([])
})

it('更换协议、密钥及离开表单均取消请求，迟到的旧结果无法覆盖新模型', async () => {
  const { form, list, api, scope } = open()
  let finish!: (value: unknown) => void
  api.listAssistantModels.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const old = list.load()
  form.draft.protocol = 'responses'
  expect(api.cancelAssistant).toHaveBeenCalledWith(api.listAssistantModels.mock.calls[0][0])
  await list.load()
  finish({ ok: true, value: ['old-model'] })
  await old
  expect(list.models.value).toEqual(['model-a', 'model-b'])
  const change = list.load(true)
  form.secret.value = 'new-key'
  await change
  expect(list.models.value).toEqual([])
  const leaving = list.load()
  scope.stop()
  await leaving
  expect(api.cancelAssistant).toHaveBeenCalledTimes(3)
  expect(list.models.value).toEqual([])
})

it('列表接口未开放、空列表或 IPC 异常时仍可手填并测试，连接测试优先', async () => {
  const { form, list, api } = open()
  api.listAssistantModels.mockResolvedValueOnce({ ok: false, error: 'model', status: 404 })
    .mockResolvedValueOnce({ ok: false, error: 'auth', status: 401 })
    .mockResolvedValueOnce({ ok: true, value: [] }).mockRejectedValueOnce(new Error('ipc'))
  await list.load()
  expect(list.notice.value).toContain('/v1/models · HTTP 404')
  await list.load(true)
  expect(list.notice.value).toContain('HTTP 401')
  await list.load(true)
  expect(list.notice.value).toContain('模型列表为空')
  await list.load(true)
  expect(list.notice.value).toContain('手动输入')
  form.draft.model = 'another-manual-id'
  await Promise.all([list.load(true), form.test()])
  expect(api.cancelAssistant).toHaveBeenCalledTimes(1)
  expect(form.verified.value).toBe(true)
  expect(form.prepare()?.endpoint.model).toBe('another-manual-id')
})
