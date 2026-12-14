import { ref, shallowRef, watch } from 'vue'
import type { SearchResult } from '../../../shared/ipc'

/** 同步在面板 setup 内调用，watch 随面板卸载自动清理。 */
export function useGlobalSearch(query: () => string, visible: () => boolean = () => true) {
  const empty: SearchResult = { peers: [], messageGroups: [], files: [] }
  const result = shallowRef(empty)
  const searching = ref(false)
  const failed = ref(false)

  const attempt = ref(0)
  // 输入后立即按回车会打开全部聊天。暂缓尚未发出的概览查询，避免与历史页争用主进程。
  let resume: (() => void) | undefined
  watch(visible, shown => { if (shown) resume?.() })
  watch([query, attempt], ([q], _previous, onCleanup) => {
    let canceled = false
    result.value = empty
    searching.value = true
    failed.value = false
    const run = async () => {
      resume = undefined
      try {
        const next = await window.pantry.search(q, 'history')
        if (!canceled) result.value = next
      } catch {
        if (!canceled) failed.value = true
      } finally {
        if (!canceled) searching.value = false
      }
    }
    const timer = setTimeout(() => {
      if (visible()) void run()
      else resume = run
    }, 200)
    onCleanup(() => {
      canceled = true
      resume = undefined
      clearTimeout(timer)
    })
  }, { immediate: true, flush: 'sync' })

  return { result, searching, failed, retry: () => { attempt.value++ } }
}
