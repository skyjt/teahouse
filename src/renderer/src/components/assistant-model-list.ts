import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import {
  assistantBaseUrl, assistantNeedsTrust, type AssistantApi, type AssistantServiceAddress
} from '../../../shared/assistant'
import { assistantError, assistantRequestId } from '../utils/assistant'
import { tr } from '../utils/i18n'

export function useAssistantModelList(
  draft: AssistantServiceAddress, secret: Ref<string>, keepKey: Ref<boolean>, missingKey: Ref<boolean | undefined>,
  paused: Ref<boolean>, api: Pick<AssistantApi, 'listAssistantModels' | 'cancelAssistant'> = window.pantry
) {
  const base = computed(() => assistantBaseUrl(draft))
  const available = computed(() => !!base.value && !paused.value && !assistantNeedsTrust(draft) &&
    (!missingKey.value || !!secret.value.trim()))
  const models = shallowRef<string[]>([])
  const pending = ref('')
  const notice = ref('')
  const loading = computed(() => !!pending.value)
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancel(): void {
    clearTimeout(timer)
    const id = pending.value
    pending.value = ''
    if (id) void api.cancelAssistant(id).catch(() => {})
  }

  async function load(refresh = false): Promise<void> {
    clearTimeout(timer)
    if (!available.value || loading.value || (!refresh && (models.value.length || notice.value))) return
    const id = assistantRequestId()
    pending.value = id
    notice.value = ''
    const { protocol, trustedBaseUrl } = draft
    const address = { protocol, baseUrl: base.value, ...(trustedBaseUrl && { trustedBaseUrl }) }
    const key = secret.value.trim() || (keepKey.value ? undefined : '')
    try {
      const result = await api.listAssistantModels(id, address, key)
      if (pending.value !== id) return
      if (result.ok) {
        models.value = result.value
        if (!models.value.length) notice.value = tr('模型列表为空，可手动输入 ID。')
      } else if (result.error !== 'cancelled') {
        const reason = result.status === 404 || result.status === 405
          ? `GET ${new URL(address.baseUrl).pathname}/models · HTTP ${result.status}` : assistantError(result.error, result.status)
        notice.value = tr('未获取到模型列表，可手动输入 ID。') + ' ' + reason
      }
    } catch {
      if (pending.value === id) notice.value = tr('未获取到模型列表，可手动输入 ID。')
    } finally {
      if (pending.value === id) pending.value = ''
    }
  }

  // 只在编辑结束、进入模型框或确认地址后拉取，避免把尚未输完的地址或密钥发出去。
  function schedule(event?: Pick<FocusEvent, 'relatedTarget'>): void {
    clearTimeout(timer)
    const next = (event?.relatedTarget as HTMLElement | null)?.id
    if (!available.value || next === 'assistant-key' || next === 'assistant-url') return
    timer = setTimeout(() => void load(), 250)
  }

  watch([() => draft.protocol, () => draft.baseUrl, () => draft.trustedBaseUrl, secret, keepKey, missingKey], () => {
    cancel()
    models.value = []
    notice.value = ''
  }, { flush: 'sync' })
  watch(() => draft.trustedBaseUrl, target => { if (target) schedule() })
  watch(paused, value => { if (value) cancel() }, { flush: 'sync' })
  onScopeDispose(cancel)
  schedule()

  return { models, loading, available, notice, schedule, load }
}
