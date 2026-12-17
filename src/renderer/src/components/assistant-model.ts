import { computed, onScopeDispose, reactive, ref, watch } from 'vue'
import {
  assistantBaseUrl, assistantNeedsTrust, assistantUrl,
  type AssistantApi, type AssistantEndpoint, type AssistantSettings
} from '../../../shared/assistant'
import { assistantError, assistantRequestId } from '../utils/assistant'
import { tr } from '../utils/i18n'

export const protocols = [
  { value: 'responses', label: 'OpenAI Responses', hint: '/v1/responses' },
  { value: 'chat', label: 'OpenAI Chat Completions', hint: '/v1/chat/completions' },
  { value: 'claude', label: 'Claude Messages', hint: '/v1/messages' }
] as const

export type Thinking = AssistantEndpoint['effort'] | 'adaptive'

export function thinkingChoices(claude: boolean) {
  return [
    { value: 'default', label: tr('跟随模型'), hint: tr('沿用服务默认值，可能开启思考。') },
    ...(claude ? [{ value: 'adaptive', label: tr('自适应'), hint: tr('按问题难度决定是否深入思考') }] as const : []),
    { value: 'off', label: tr('关闭思考'), hint: tr('不启用额外思考') },
    { value: 'low', label: tr('低'), hint: tr('快速回复、简单润色') },
    { value: 'medium', label: tr('中'), hint: tr('整理草稿、回顾未读') },
    { value: 'high', label: tr('高'), hint: tr('梳理复杂讨论，可能需要更久') },
    { value: 'xhigh', label: tr('极高'), hint: tr('深入分析多条线索') },
    { value: 'max', label: tr('最高'), hint: tr('最深入的推理，耗时可能更长') }
  ] as const
}

export function thinkingValue(endpoint?: AssistantEndpoint | null): Thinking {
  return endpoint?.adaptive && endpoint.effort === 'default' ? 'adaptive' : endpoint?.effort ?? 'default'
}

export function withThinking(endpoint: AssistantEndpoint, value: Thinking): AssistantEndpoint {
  const adaptive = endpoint.protocol === 'claude' && value !== 'default' && value !== 'off'
  return { ...endpoint, adaptive, effort: value === 'adaptive' ? 'default' : value }
}

// 编辑期间不改动已生效配置。凭据为空时，只有未动过地址、协议和密钥的原服务可沿用已保存密钥。
export function useAssistantModel(
  kind: 'chat' | 'embedding',
  settings: AssistantSettings,
  api: Pick<AssistantApi, 'testAssistant' | 'cancelAssistant'> = window.pantry
) {
  const saved = settings[kind]
  const draft = reactive<AssistantEndpoint>(saved ? { ...saved } :
    { protocol: kind, baseUrl: '', model: '', effort: 'default', adaptive: false })
  const secret = ref('')
  const keepKey = ref(kind === 'chat' ? settings.hasChatKey : settings.hasEmbeddingKey)
  const missingKey = ref(kind === 'chat' ? settings.missingChatKey : settings.missingEmbeddingKey)
  const url = computed(() => assistantUrl(draft))
  const activeTest = ref('')
  const verified = ref(false)
  const error = ref('')
  const invalidField = ref<'baseUrl' | 'model'>()

  function clearKey(): void {
    missingKey.value = false
    keepKey.value = false
    secret.value = ''
  }
  function stop(): void {
    const id = activeTest.value
    activeTest.value = ''
    verified.value = false
    error.value = ''
    invalidField.value = undefined
    if (id) void api.cancelAssistant(id).catch(() => {})
  }

  watch([() => draft.baseUrl, () => draft.protocol], () => {
    clearKey()
    delete draft.trustedBaseUrl
  }, { flush: 'sync' })
  watch([() => draft.baseUrl, () => draft.protocol, () => draft.model], () => {
    draft.effort = 'default'
    draft.adaptive = false
  }, { flush: 'sync' })
  watch([draft, secret, keepKey, missingKey], stop, { flush: 'sync' })
  onScopeDispose(() => {
    stop()
    clearKey()
  })

  function prepare(revoke = false) {
    if (!url.value) {
      invalidField.value = 'baseUrl'
      error.value = draft.baseUrl.trim() ? tr('请核对服务地址和接口路径') : tr('请填写服务地址')
      return
    }
    if (assistantNeedsTrust(draft) && !revoke) {
      error.value = assistantError('trust')
      return
    }
    const model = draft.model.trim()
    if (!model || /\s/.test(model)) {
      invalidField.value = 'model'
      error.value = tr('请填写模型 ID，名称中不能有空格。')
      return
    }
    if (!secret.value.trim() && missingKey.value) {
      error.value = assistantError('auth')
      return
    }
    const endpoint = { ...draft, baseUrl: assistantBaseUrl(draft), model }
    const key = !secret.value.trim() && keepKey.value ? undefined : secret.value.trim()
    return { endpoint, key }
  }

  async function test(): Promise<void> {
    if (activeTest.value) return stop()
    const request = prepare()
    if (!request) return
    stop()
    const id = assistantRequestId()
    activeTest.value = id
    try {
      const result = await api.testAssistant(id, request.endpoint, request.key)
      if (activeTest.value !== id) return
      if (result.ok) verified.value = true
      else error.value = assistantError(result.error, result.status)
    } catch {
      if (activeTest.value === id) error.value = tr('测试连接失败，请稍后重试。')
    } finally {
      if (activeTest.value === id) activeTest.value = ''
    }
  }

  return { draft, secret, keepKey, missingKey, url, activeTest, verified, error, invalidField, clearKey, stop, test, prepare }
}
