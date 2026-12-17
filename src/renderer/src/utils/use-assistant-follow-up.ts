import { ref, shallowRef, watch } from 'vue'
import type { AssistantFollowUp, AssistantSource } from '../../../shared/assistant'

interface FollowUpScope {
  convId: string
  self: string
  revision: number
  latest: string
  dismissedQuestion?: string
}

interface Activity {
  nextCheck: number
  shown: Map<string, number>
  quiet?: { seq: number; until: number }
}

// 聊天组件切换时会重建。只短暂记住编号、序号和计时，不保存原话或姓名。
const recent = new Map<string, Activity>()
const fiveMinutes = 5 * 60_000
const key = (scope: FollowUpScope) => JSON.stringify([scope.self, scope.convId])

function activity(scope: FollowUpScope): Activity {
  const id = key(scope)
  const state = recent.get(id) ?? { nextCheck: 0, shown: new Map<string, number>() }
  recent.delete(id)
  recent.set(id, state)
  if (recent.size > 128) recent.delete(recent.keys().next().value!)
  return state
}

function canShow(state: Activity, { source, kind }: AssistantFollowUp): boolean {
  const now = performance.now()
  if ((state.shown.get(source.msgId) ?? 0) > now) return false
  // 同一批里的旧问题和旧承诺暂时让位。另一条明确的审批结果仍可提示。
  if (kind !== 'approved' && kind !== 'returned' && state.quiet &&
      state.quiet.until > now && source.seq <= state.quiet.seq) return false
  state.shown.set(source.msgId, now + fiveMinutes)
  if (state.shown.size > 16) state.shown.delete(state.shown.keys().next().value!)
  return true
}

/** 仅在会话末尾空闲时检查。切窗、编辑和消息变更同时作废延迟计时与在途结果。 */
export function useAssistantFollowUp(scope: () => FollowUpScope | undefined) {
  const item = shallowRef<AssistantFollowUp>()
  const opened = ref(false)
  const change = ref(0)
  const pausedAt = ref<string>()
  const batch = (current: FollowUpScope) => JSON.stringify([current.self, current.convId, current.latest])

  function clear(): void {
    item.value = undefined
    opened.value = false
  }

  function interacted(): void {
    const current = scope()
    const source = item.value?.source
    if (!current || !source || source.convId !== current.convId) return
    const state = activity(current)
    const now = performance.now()
    const until = now + 30 * 60_000
    state.shown.set(source.msgId, until)
    const through = state.quiet && state.quiet.until > now ? state.quiet.seq : 0
    state.quiet = { seq: Math.max(through, source.seq), until }
  }

  watch(opened, open => { if (open) interacted() }, { flush: 'sync' })

  function quiet(recorded?: AssistantSource): void {
    // 书签写入完成时，原气泡可能已被另一条提醒替代。
    const target = item.value?.origin ?? item.value?.source
    if (recorded && (target?.msgId !== recorded.msgId || target.convId !== recorded.convId)) return
    interacted()
    const current = scope()
    if (current) pausedAt.value = batch(current)
    clear()
  }

  function dismiss(): void {
    const current = item.value
    quiet()
    if (!current) return
    const { convId, msgId, seq, ts } = current.source
    // 即使引用已经失效或暂时无法落盘，本次阅读也不接着弹另一条。
    void window.pantry.assistantFollowUp({ action: 'dismiss', source: { convId, msgId, seq, ts } }).catch(() => {})
  }

  watch([scope, change, pausedAt], ([current, version], _, cleanup) => {
    clear()
    if (!current) return
    const { convId } = current
    const state = activity(current)
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function check(): Promise<void> {
      state.nextCheck = performance.now() + 5000
      const response = await window.pantry.assistantFollowUp({ action: 'check', convId }).catch(() => undefined)
      if (stopped || change.value !== version) return
      const next = response?.ok ? response.value : null
      if (next?.source.convId === convId && (!next.origin || next.origin.convId === convId) &&
          !(next.kind === 'reply' && next.source.msgId === current?.dismissedQuestion) && canShow(state, next)) {
        item.value = next
        return
      }
      // 长时间停在同一会话，也能跨过半小时/两小时的静置门槛。后台窗口不轮询。
      if (response?.ok) timer = setTimeout(check, fiveMinutes)
    }
    const invalidate = (event: { convId: string }) => {
      if (event.convId === convId) {
        clear()
        pausedAt.value = undefined
        change.value++
      }
    }
    const api = window.pantry
    const stops = [api.onMsgNew(invalidate), api.onMsgUpdated(invalidate), api.onMsgStatus(invalidate)]
    // 收起后暂停轮询，仍监听状态事件。较早的消息刚刚送达时，末行 ID 不会改变。
    if (pausedAt.value !== batch(current)) timer = setTimeout(check, Math.max(1400, state.nextCheck - performance.now()))
    cleanup(() => {
      stopped = true
      clearTimeout(timer)
      for (const stop of stops) stop()
    })
  }, { immediate: true })

  return { item, opened, dismiss, quiet }
}
