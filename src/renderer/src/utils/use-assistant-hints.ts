import { computed, reactive, shallowRef, watch } from 'vue'

type Hint = 'recap' | 'reply' | 'rewrite'
type Seen = { batch?: number; question?: string; rewrite?: boolean }

// 只记批次、消息 ID 和是否收起过当前草稿，不缓存文字。会话切换后也生效。
const seen = new Map<string, Seen>()

interface HintState {
  enabled: boolean
  draft: string
  canSend: boolean
  question?: { id: string; ts: number }
  batch?: number
  unread?: number
}

function worthEditing(draft: string): boolean {
  // 仅在停笔后检查。粘贴一个长链接、表情或一串空白不需要润色。
  const text = draft.replace(/(?:https?:\/\/|www\.)\S+/ig, '').trim()
  return /\p{L}/u.test(text) && [...text.replace(/\s/g, '').slice(0, 20)].length >= 10
}

export function useAssistantHints(key: string, state: HintState) {
  const closed = reactive<Seen>({ ...seen.get(key) })
  const ready = shallowRef<Seen>({})
  const showRewrite = computed(() => !!ready.value.rewrite && !closed.rewrite)
  const showRecap = computed(() => ready.value.batch !== undefined && closed.batch !== ready.value.batch)
  const showReply = computed(() => !!ready.value.question && closed.question !== ready.value.question)

  function remember(value: Seen): void {
    const previous = seen.get(key)
    seen.delete(key)
    seen.set(key, { ...previous, ...value })
    if (seen.size > 128) seen.delete(seen.keys().next().value!)
  }

  function dismiss(kind: Hint): void {
    const change = kind === 'rewrite' ? { rewrite: true }
      : kind === 'recap' ? { batch: state.batch } : { question: state.question?.id }
    Object.assign(closed, change)
    remember(change)
  }

  watch((): HintState => {
    // 有草稿时不订阅群消息和未读变化，避免每条新消息都重启停笔计时。
    const { enabled, draft, canSend } = state
    if (draft || !enabled) return { enabled, draft, canSend }
    return { enabled, draft, canSend, question: state.question, batch: state.batch, unread: state.unread }
  }, ({ enabled, draft, canSend, question, batch, unread }, _, cleanup) => {
    ready.value = {}
    if (!draft && closed.rewrite) {
      closed.rewrite = false
      remember({ rewrite: false })
    }
    if (!enabled) return
    if (draft) {
      if (!canSend || closed.rewrite || draft.length < 10) return
    } else if (!question && batch === undefined) return

    // 等同事把连续几条话说完。组词、滚动、切窗或继续输入都会取消这次计时。
    const timer = setTimeout(() => {
      if (draft) {
        if (worthEditing(draft)) ready.value = { rewrite: true }
        return
      }
      // 已经读过很久的问题留给右键主动选择。刚打开的未读批次不受此限制。
      // 本次组件已经展示过的批次也算已见。失焦、组词、清空草稿都不应重新弹出同一批回顾。
      const freshBatch = batch !== undefined && unread !== undefined && batch !== closed.batch &&
        batch !== seen.get(key)?.batch
      const recent = question && Date.now() - question.ts <= 30 * 60_000
      ready.value = {
        // 只有一条时直接读原话，0 代表未能核实数量，沿用「最近消息」。
        batch: freshBatch && unread !== 1 ? batch : undefined,
        question: freshBatch || recent ? question?.id : undefined
      }
      if (freshBatch) remember({ batch })
    }, draft ? 1000 : 480)
    cleanup(() => clearTimeout(timer))
  }, { immediate: true })
  return { showRecap, showReply, showRewrite, dismiss, dismissedQuestion: computed(() => closed.question) }
}
