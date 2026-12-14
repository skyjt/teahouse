import { computed, onScopeDispose, ref, type Ref } from 'vue'
import type { ConversationMessageHit } from '../../../shared/ipc'
import { isImeCompositionKey } from './ime'

/** 原生下拉框按位置响应上下键。选中项只在缺失时补入末尾，避免每次移动后又跳到第一项。 */
export function historyScopeChoices(initial: string | null, origin: string | null,
  recent: readonly { id: string }[], active: string | null, selected: string | null): string[] {
  const ids = [initial, origin, ...recent.map(c => c.id), active, selected]
  return [...new Set(ids.filter((id): id is string => !!id))]
}

export function historyEnterDirection(event: KeyboardEvent, composing: boolean): -1 | 1 | undefined {
  if (event.key !== 'Enter' || event.defaultPrevented || event.repeat || event.ctrlKey || event.altKey ||
    event.metaKey || isImeCompositionKey(event, composing)) return
  return event.shiftKey ? -1 : 1
}

interface HistoryResults {
  hits: Ref<ConversationMessageHit[]>
  more: Ref<boolean>
  loading: Ref<boolean>
  loadPage: () => Promise<void>
  open: (hit: ConversationMessageHit, current: () => boolean) => Promise<boolean | undefined>
  located: () => void
}

export function useHistoryNavigation(results: HistoryResults) {
  const { hits, more, loading } = results
  const selected = ref('')
  const locating = ref('')
  const locationError = ref(false)
  let run = 0
  const selectedIndex = computed(() => selected.value ? hits.value.findIndex(hit => hit.msgId === selected.value) : -1)
  const navigation = computed(() => {
    const hit = hits.value[selectedIndex.value]
    return hit ? { convId: hit.convId, msgId: hit.msgId, index: selectedIndex.value + 1,
      total: more.value ? null : hits.value.length } : null
  })

  function resetNavigation(): void {
    run++
    selected.value = locating.value = ''
    locationError.value = false
  }
  onScopeDispose(resetNavigation)

  async function locate(hit: ConversationMessageHit): Promise<boolean> {
    if (!hits.value.includes(hit)) return false
    const attempt = ++run
    const current = () => attempt === run
    locationError.value = false
    locating.value = hit.msgId
    try {
      const found = await results.open(hit, current)
      if (!current()) return false
      if (!found) {
        locationError.value = true
        return false
      }
      selected.value = hit.msgId
      results.located()
      return true
    } catch {
      if (current()) locationError.value = true
      return false
    } finally {
      if (current()) locating.value = ''
    }
  }

  async function step(direction: -1 | 1, active: () => boolean): Promise<boolean> {
    if (locating.value || (loading.value && hits.value.length)) return false
    const next = selectedIndex.value < 0 ? 0 : selectedIndex.value + direction
    const attempt = run
    // 查询框回车可提前启动首屏查询，翻到已加载的末尾时只请求下一页。
    if (next === hits.value.length && (more.value || loading.value)) await results.loadPage()
    const hit = hits.value[next]
    if (attempt !== run || !hit || !active()) return false
    return locate(hit)
  }

  return { selected, selectedIndex, navigation, locating, locationError, resetNavigation, locate, step }
}
