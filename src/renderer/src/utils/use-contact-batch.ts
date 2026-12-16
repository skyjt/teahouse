import { computed, nextTick, ref, watch } from 'vue'

export const contactBatchSize = 40

/** 对已经筛选好的完整名单分批显示，在线状态或已选项变化不重置进度。 */
export function useContactBatch<T>(
  contacts: () => readonly T[],
  resetKey?: () => string | boolean,
  initialSize = contactBatchSize
) {
  const list = ref<HTMLElement | null>(null)
  const limit = ref(initialSize)
  const matches = computed(contacts)
  const rows = computed(() => {
    const all = matches.value
    return all.length <= limit.value ? all : all.slice(0, limit.value)
  })
  const remaining = computed(() => Math.max(0, matches.value.length - limit.value))

  if (resetKey) {
    watch(resetKey, () => {
      limit.value = initialSize
      if (list.value) list.value.scrollTop = 0
    })
  }

  function showMore(event?: MouseEvent): void {
    const firstNew = rows.value.length
    limit.value += contactBatchSize
    if (event?.detail === 0 && list.value) {
      // 键盘触发时从新增的第一行继续选择，避免 Tab 跳过整批。
      void nextTick(() => {
        const controls = 'button:enabled, input:enabled'
        for (let i = firstNew; i < rows.value.length; i++) {
          const row = list.value?.children[i] as HTMLElement | undefined
          const control = row?.matches(controls) ? row : row?.querySelector<HTMLElement>(controls)
          if (control) return control.focus()
        }
      })
    }
  }

  return { list, rows, remaining, showMore }
}
